package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

// AutomationRuleDTO represents an event-driven workflow rule configured for a Work Group.
type AutomationRuleDTO struct {
	ID              string          `json:"id"`
	WorkGroupID     string          `json:"work_group_id"`
	Name            string          `json:"name"`
	TriggerEvent    string          `json:"trigger_event"`
	Condition       json.RawMessage `json:"condition"`
	ActionType      string          `json:"action_type"`
	ActionConfig    json.RawMessage `json:"action_config"`
	Enabled         bool            `json:"enabled"`
	RunCount        int             `json:"run_count"`
	LastTriggeredAt *time.Time      `json:"last_triggered_at"`
	CreatedAt       time.Time       `json:"created_at"`
}

// AutomationRunDTO records a rule execution event for observability.
type AutomationRunDTO struct {
	ID           string    `json:"id"`
	RuleID       string    `json:"rule_id"`
	RuleName     string    `json:"rule_name"`
	TriggerEvent string    `json:"trigger_event"`
	Status       string    `json:"status"`
	Summary      string    `json:"summary"`
	CreatedAt    time.Time `json:"created_at"`
}

// ListAutomations returns configured workflow rules and recent execution logs for a Work Group.
func (e *Env) ListAutomations(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewGroup); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, work_group_id, name, trigger_event, condition_json, action_type, action_config_json,
		       enabled, run_count, last_triggered_at, created_at
		FROM automation_rules
		WHERE work_group_id = $1
		ORDER BY created_at DESC
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list automations"})
	}
	defer rows.Close()

	rules := []AutomationRuleDTO{}
	for rows.Next() {
		var r AutomationRuleDTO
		if err := rows.Scan(
			&r.ID, &r.WorkGroupID, &r.Name, &r.TriggerEvent, &r.Condition, &r.ActionType, &r.ActionConfig,
			&r.Enabled, &r.RunCount, &r.LastTriggeredAt, &r.CreatedAt,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		rules = append(rules, r)
	}

	runs := []AutomationRunDTO{}
	if runRows, err := e.Pool.Query(c.Context(), `
		SELECT ar.id, ar.rule_id, r.name, ar.trigger_event, ar.status, ar.summary, ar.created_at
		FROM automation_runs ar
		JOIN automation_rules r ON r.id = ar.rule_id
		WHERE ar.work_group_id = $1
		ORDER BY ar.created_at DESC
		LIMIT 25
	`, groupID); err == nil {
		defer runRows.Close()
		for runRows.Next() {
			var rr AutomationRunDTO
			if runRows.Scan(&rr.ID, &rr.RuleID, &rr.RuleName, &rr.TriggerEvent, &rr.Status, &rr.Summary, &rr.CreatedAt) == nil {
				runs = append(runs, rr)
			}
		}
	}

	return c.JSON(fiber.Map{"rules": rules, "runs": runs})
}

// CreateAutomation creates a new event-driven workflow automation rule in a Work Group.
func (e *Env) CreateAutomation(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageGroup); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Name         string         `json:"name"`
		TriggerEvent string         `json:"trigger_event"`
		Condition    map[string]any `json:"condition"`
		ActionType   string         `json:"action_type"`
		ActionConfig map[string]any `json:"action_config"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "rule name is required"})
	}
	switch body.TriggerEvent {
	case "git.pr_merged", "git.push", "asset.approved", "asset.in_review", "task.created", "task.status_changed":
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "unsupported trigger_event"})
	}
	switch body.ActionType {
	case "post_channel_message":
		chID, _ := body.ActionConfig["channel_id"].(string)
		if chID == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "channel_id is required for post_channel_message"})
		}
		var ok bool
		_ = e.Pool.QueryRow(c.Context(), `
			SELECT EXISTS(SELECT 1 FROM channels WHERE id = $1 AND work_group_id = $2 AND kind IN ('text', 'git_feed'))
		`, chID, groupID).Scan(&ok)
		if !ok {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "channel_id must belong to this work group"})
		}
	case "move_linked_tasks_status":
		st, _ := body.ActionConfig["target_status"].(string)
		switch st {
		case "backlog", "todo", "in_progress", "in_review", "done":
		default:
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "valid target_status required for move_linked_tasks_status"})
		}
	case "notify_members":
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "unsupported action_type"})
	}

	if body.Condition == nil {
		body.Condition = map[string]any{}
	}
	if body.ActionConfig == nil {
		body.ActionConfig = map[string]any{}
	}
	condRaw, _ := json.Marshal(body.Condition)
	cfgRaw, _ := json.Marshal(body.ActionConfig)

	var r AutomationRuleDTO
	err := e.Pool.QueryRow(c.Context(), `
		INSERT INTO automation_rules (work_group_id, name, trigger_event, condition_json, action_type, action_config_json, created_by)
		VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7)
		RETURNING id, work_group_id, name, trigger_event, condition_json, action_type, action_config_json,
		          enabled, run_count, last_triggered_at, created_at
	`, groupID, name, body.TriggerEvent, condRaw, body.ActionType, cfgRaw, uid).Scan(
		&r.ID, &r.WorkGroupID, &r.Name, &r.TriggerEvent, &r.Condition, &r.ActionType, &r.ActionConfig,
		&r.Enabled, &r.RunCount, &r.LastTriggeredAt, &r.CreatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create automation rule"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "automation.created",
		TargetType:  "automation_rule",
		TargetID:    r.ID,
		Metadata:    map[string]any{"name": r.Name, "trigger": r.TriggerEvent, "action": r.ActionType},
		IPAddress:   c.IP(),
	})

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"rule": r})
}

// ToggleAutomation enables or disables an automation rule.
func (e *Env) ToggleAutomation(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	ruleID := c.Params("ruleId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageGroup); err != nil {
		return handleRBACErr(c, err)
	}

	var enabled bool
	err := e.Pool.QueryRow(c.Context(), `
		UPDATE automation_rules SET enabled = NOT enabled
		WHERE id = $1 AND work_group_id = $2
		RETURNING enabled
	`, ruleID, groupID).Scan(&enabled)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "automation rule not found"})
	}
	return c.JSON(fiber.Map{"enabled": enabled})
}

// DeleteAutomation deletes a workflow automation rule.
func (e *Env) DeleteAutomation(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	ruleID := c.Params("ruleId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageGroup); err != nil {
		return handleRBACErr(c, err)
	}

	cmd, err := e.Pool.Exec(c.Context(), `DELETE FROM automation_rules WHERE id = $1 AND work_group_id = $2`, ruleID, groupID)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "automation rule not found"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "automation.deleted",
		TargetType:  "automation_rule",
		TargetID:    ruleID,
		IPAddress:   c.IP(),
	})
	return c.JSON(fiber.Map{"deleted": true})
}

// matchesAutomationCondition checks optional filter fields (e.g. branch, status, priority) against event metadata.
func matchesAutomationCondition(condRaw []byte, ctxData map[string]string) bool {
	if len(condRaw) == 0 {
		return true
	}
	var cond map[string]string
	if err := json.Unmarshal(condRaw, &cond); err != nil || len(cond) == 0 {
		return true
	}
	for k, expected := range cond {
		exp := strings.TrimSpace(expected)
		if exp == "" {
			continue
		}
		if !strings.EqualFold(strings.TrimSpace(ctxData[k]), exp) {
			return false
		}
	}
	return true
}

// renderAutomationTemplate substitutes supported {{key}} placeholders cleanly.
func renderAutomationTemplate(tmpl string, ctxData map[string]string) string {
	out := strings.TrimSpace(tmpl)
	if out == "" {
		out = "[Automation] Event {{event}}: {{title}}"
	}
	for k, v := range ctxData {
		out = strings.ReplaceAll(out, "{{"+k+"}}", v)
	}
	return out
}

// fireAutomations asynchronously executes matching enabled workflow rules for a Work Group event.
func (e *Env) fireAutomations(workGroupID, triggerEvent string, ctxData map[string]string, taskCodes []string) {
	if e.Pool == nil || workGroupID == "" {
		return
	}
	if ctxData == nil {
		ctxData = map[string]string{}
	}
	ctxData["event"] = triggerEvent

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()

		rows, err := e.Pool.Query(ctx, `
			SELECT id, name, condition_json, action_type, action_config_json
			FROM automation_rules
			WHERE work_group_id = $1 AND trigger_event = $2 AND enabled = TRUE
		`, workGroupID, triggerEvent)
		if err != nil {
			return
		}
		defer rows.Close()

		type ruleRow struct {
			ID         string
			Name       string
			CondRaw    []byte
			ActionType string
			CfgRaw     []byte
		}
		var matched []ruleRow
		for rows.Next() {
			var r ruleRow
			if rows.Scan(&r.ID, &r.Name, &r.CondRaw, &r.ActionType, &r.CfgRaw) == nil {
				if matchesAutomationCondition(r.CondRaw, ctxData) {
					matched = append(matched, r)
				}
			}
		}

		for _, r := range matched {
			var cfg map[string]string
			_ = json.Unmarshal(r.CfgRaw, &cfg)

			status := "ok"
			summary := ""

			switch r.ActionType {
			case "post_channel_message":
				chID := cfg["channel_id"]
				msgBody := renderAutomationTemplate(cfg["message_template"], ctxData)
				if chID == "" {
					status = "error"
					summary = "missing channel_id"
				} else if err := e.postAutomationSystemMessage(ctx, workGroupID, chID, msgBody); err != nil {
					status = "error"
					summary = err.Error()
				} else {
					summary = "Posted update to channel"
				}

			case "move_linked_tasks_status":
				targetStatus := cfg["target_status"]
				if targetStatus == "" {
					targetStatus = "done"
				}
				if len(taskCodes) == 0 {
					summary = "No #TASK codes referenced in event"
				} else {
					cmd, err := e.Pool.Exec(ctx, `
						UPDATE tasks SET status = $3, updated_at = NOW()
						WHERE work_group_id = $1 AND code = ANY($2) AND deleted_at IS NULL
					`, workGroupID, taskCodes, targetStatus)
					if err != nil {
						status = "error"
						summary = "failed updating linked tasks"
					} else {
						summary = fmt.Sprintf("Moved %d linked task(s) to %s", cmd.RowsAffected(), targetStatus)
					}
				}

			case "notify_members":
				title := "Automation: " + r.Name
				body := renderAutomationTemplate(cfg["message_template"], ctxData)
				link := fmt.Sprintf("/groups/%s/tasks", workGroupID)
				if strings.HasPrefix(triggerEvent, "asset.") {
					link = fmt.Sprintf("/groups/%s/media", workGroupID)
				} else if strings.HasPrefix(triggerEvent, "git.") {
					link = fmt.Sprintf("/groups/%s/git", workGroupID)
				}
				memberRows, err := e.Pool.Query(ctx, `
					SELECT DISTINCT u.id
					FROM users u
					LEFT JOIN group_memberships gm ON gm.user_id = u.id AND gm.work_group_id = $1
					WHERE u.is_active = TRUE AND (gm.user_id IS NOT NULL OR u.is_org_owner = TRUE)
					LIMIT 50
				`, workGroupID)
				if err != nil {
					status = "error"
					summary = "failed resolving recipients"
				} else {
					var count int
					var recipients []string
					for memberRows.Next() {
						var uid string
						if memberRows.Scan(&uid) == nil {
							recipients = append(recipients, uid)
						}
					}
					memberRows.Close()
					for _, uid := range recipients {
						var nID string
						var createdAt time.Time
						if err := e.Pool.QueryRow(ctx, `
							INSERT INTO notifications (user_id, kind, title, body, link)
							VALUES ($1, 'automation', $2, $3, $4)
							RETURNING id, created_at
						`, uid, title, body, link).Scan(&nID, &createdAt); err == nil {
							count++
							if e.Hub != nil {
								e.Hub.BroadcastUser(uid, "notification.created", "", map[string]any{
									"id":         nID,
									"kind":       "automation",
									"title":      title,
									"body":       body,
									"link":       link,
									"read_at":    nil,
									"created_at": createdAt,
								})
							}
						}
					}
					summary = fmt.Sprintf("Notified %d workspace member(s)", count)
				}
			}

			_, _ = e.Pool.Exec(ctx, `
				INSERT INTO automation_runs (rule_id, work_group_id, trigger_event, status, summary)
				VALUES ($1, $2, $3, $4, $5)
			`, r.ID, workGroupID, triggerEvent, status, summary)
			_, _ = e.Pool.Exec(ctx, `
				UPDATE automation_rules SET run_count = run_count + 1, last_triggered_at = NOW() WHERE id = $1
			`, r.ID)
		}
	}()
}

func (e *Env) postAutomationSystemMessage(ctx context.Context, groupID, channelID, body string) error {
	var valid bool
	_ = e.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM channels WHERE id = $1 AND work_group_id = $2)`, channelID, groupID).Scan(&valid)
	if !valid {
		return fmt.Errorf("target channel no longer belongs to work group")
	}

	var m MessageDTO
	err := e.Pool.QueryRow(ctx, `
		INSERT INTO messages (channel_id, author_id, kind, body, metadata_json)
		VALUES ($1, NULL, 'system', $2, '{"source":"automation"}'::jsonb)
		RETURNING id, channel_id, author_id, parent_message_id, kind, body, metadata_json, edited_at, created_at
	`, channelID, body).Scan(
		&m.ID, &m.ChannelID, &m.AuthorID, &m.ParentMessageID, &m.Kind, &m.Body, &m.Metadata, &m.EditedAt, &m.CreatedAt,
	)
	if err != nil {
		return err
	}
	m.AuthorUsername = "automation-bot"
	m.AuthorName = "Nexus Automation"
	m.Reactions = []ReactionSummary{}
	if e.Hub != nil {
		e.Hub.BroadcastChannel(channelID, "message.created", m)
	}
	return nil
}
