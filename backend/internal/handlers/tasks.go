package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

// TaskDTO represents a Jira-style issue / task card with hierarchy, sprint, points, assignees, and dependencies.
type TaskDTO struct {
	ID               string     `json:"id"`
	WorkGroupID      string     `json:"work_group_id"`
	Code             string     `json:"code"`
	Title            string     `json:"title"`
	Description      string     `json:"description"`
	IssueType        string     `json:"issue_type"`
	Status           string     `json:"status"`
	Priority         string     `json:"priority"`
	StoryPoints      *int       `json:"story_points"`
	SprintID         *string    `json:"sprint_id"`
	Position         int        `json:"position"`
	ParentTaskID     *string    `json:"parent_task_id"`
	ReporterID       *string    `json:"reporter_id"`
	ExternalJiraKey  string     `json:"external_jira_key"`
	ExternalJiraURL  string     `json:"external_jira_url"`
	DueAt            *time.Time `json:"due_at"`
	RecurrenceRule   string     `json:"recurrence_rule"`
	Tags             []string   `json:"tags"`
	AssigneeIDs      []string   `json:"assignee_ids"`
	BlockedByIDs     []string   `json:"blocked_by_ids"`
	CommentCount     int        `json:"comment_count"`
	SubtaskCount     int        `json:"subtask_count"`
	SubtaskDoneCount int        `json:"subtask_done_count"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`
}

const taskSelectProjection = `
	t.id, t.work_group_id, t.code, t.title, t.description, t.issue_type,
	t.status, t.priority, t.story_points, t.sprint_id, t.position, t.parent_task_id,
	t.reporter_id, t.external_jira_key, t.external_jira_url, t.due_at,
	t.recurrence_rule, t.tags,
	COALESCE(ARRAY(SELECT ta.user_id::text FROM task_assignees ta WHERE ta.task_id = t.id), '{}') AS assignees,
	COALESCE(ARRAY(SELECT td.depends_on_task_id::text FROM task_dependencies td WHERE td.task_id = t.id), '{}') AS blocked_by,
	(SELECT COUNT(*)::int FROM task_comments tc WHERE tc.task_id = t.id AND tc.deleted_at IS NULL) AS comment_count,
	(SELECT COUNT(*)::int FROM tasks st WHERE st.parent_task_id = t.id AND st.deleted_at IS NULL) AS subtask_count,
	(SELECT COUNT(*)::int FROM tasks st WHERE st.parent_task_id = t.id AND st.deleted_at IS NULL AND st.status = 'done') AS subtask_done_count,
	t.created_at, t.updated_at
`

func scanTaskRow(row pgx.Row) (TaskDTO, error) {
	var t TaskDTO
	var tagsRaw []byte
	err := row.Scan(
		&t.ID, &t.WorkGroupID, &t.Code, &t.Title, &t.Description, &t.IssueType,
		&t.Status, &t.Priority, &t.StoryPoints, &t.SprintID, &t.Position, &t.ParentTaskID,
		&t.ReporterID, &t.ExternalJiraKey, &t.ExternalJiraURL, &t.DueAt,
		&t.RecurrenceRule, &tagsRaw,
		&t.AssigneeIDs, &t.BlockedByIDs,
		&t.CommentCount, &t.SubtaskCount, &t.SubtaskDoneCount,
		&t.CreatedAt, &t.UpdatedAt,
	)
	if err != nil {
		return t, err
	}
	_ = json.Unmarshal(tagsRaw, &t.Tags)
	if t.Tags == nil {
		t.Tags = []string{}
	}
	if t.AssigneeIDs == nil {
		t.AssigneeIDs = []string{}
	}
	if t.BlockedByIDs == nil {
		t.BlockedByIDs = []string{}
	}
	return t, nil
}

func fetchTaskDTOByID(ctx context.Context, dbq queryRower, taskID string) (TaskDTO, error) {
	return scanTaskRow(dbq.QueryRow(ctx, `
		SELECT `+taskSelectProjection+`
		FROM tasks t
		WHERE t.id = $1 AND t.deleted_at IS NULL
	`, taskID))
}

func isValidTaskStatus(s string) bool {
	switch s {
	case "backlog", "todo", "in_progress", "in_review", "done":
		return true
	default:
		return false
	}
}

func isValidTaskPriority(p string) bool {
	switch p {
	case "low", "medium", "high", "urgent":
		return true
	default:
		return false
	}
}

func isValidIssueType(it string) bool {
	switch it {
	case "epic", "story", "task", "bug", "subtask":
		return true
	default:
		return false
	}
}

func isValidRecurrence(r string) bool {
	switch r {
	case "", "daily", "weekly", "monthly":
		return true
	default:
		return false
	}
}

func validateStoryPoints(sp *int) error {
	if sp == nil {
		return nil
	}
	if *sp < 0 || *sp > 100 {
		return errors.New("story_points must be between 0 and 100")
	}
	return nil
}

func validateExternalJiraFields(key, rawURL string) (string, string, error) {
	k := strings.ToUpper(strings.TrimSpace(key))
	if len([]rune(k)) > 32 {
		return "", "", errors.New("external_jira_key cannot exceed 32 characters")
	}
	u := strings.TrimSpace(rawURL)
	if u != "" {
		parsed, err := url.Parse(u)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
			return "", "", errors.New("external_jira_url must be a valid http or https URL")
		}
	}
	return k, u, nil
}

func verifyOptionalTaskRefs(ctx context.Context, tx pgx.Tx, groupID, selfTaskID string, sprintID, parentTaskID *string) error {
	if sprintID != nil && *sprintID != "" {
		var ok bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM sprints WHERE id = $1 AND work_group_id = $2)`, *sprintID, groupID).Scan(&ok); err != nil || !ok {
			return errors.New("sprint does not belong to this work group")
		}
	}
	if parentTaskID != nil && *parentTaskID != "" {
		if selfTaskID != "" && *parentTaskID == selfTaskID {
			return errors.New("issue cannot be its own parent")
		}
		var ok bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM tasks WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL)`, *parentTaskID, groupID).Scan(&ok); err != nil || !ok {
			return errors.New("parent issue does not belong to this work group")
		}
	}
	return nil
}

func nextGroupTaskCode(ctx context.Context, tx pgx.Tx, groupID string) (string, error) {
	var slug string
	var nextNum int
	err := tx.QueryRow(ctx, `
		UPDATE work_groups
		SET task_seq = task_seq + 1
		WHERE id = $1 AND archived_at IS NULL
		RETURNING slug, task_seq
	`, groupID).Scan(&slug, &nextNum)
	if err != nil {
		return "", err
	}
	prefix := strings.ToUpper(slug)
	if len(prefix) > 4 {
		prefix = prefix[:4]
	}
	return fmt.Sprintf("%s-%d", prefix, nextNum), nil
}

func touchesJiraIssueFields(issueType string, sprintID *string, storyPoints *int, extKey, extURL string) bool {
	if issueType == "epic" || issueType == "story" || issueType == "bug" {
		return true
	}
	if sprintID != nil && strings.TrimSpace(*sprintID) != "" {
		return true
	}
	if storyPoints != nil {
		return true
	}
	return strings.TrimSpace(extKey) != "" || strings.TrimSpace(extURL) != ""
}

// ListTasks returns all accessible tasks/issues in a Work Group ordered by status/position/due date.
func (e *Env) ListTasks(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	acc, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.HasAny(acc.Permissions, rbac.PermViewTasks|rbac.PermViewJira, isOwner) {
		return handleRBACErr(c, rbac.ErrForbidden)
	}
	canViewJira := rbac.Has(acc.Permissions, rbac.PermViewJira, isOwner)

	rows, err := e.Pool.Query(c.Context(), `
		SELECT `+taskSelectProjection+`
		FROM tasks t
		WHERE t.work_group_id = $1 AND t.deleted_at IS NULL
		  AND ($2::boolean OR (
			t.issue_type IN ('task', 'subtask')
			AND t.sprint_id IS NULL
			AND COALESCE(t.external_jira_key, '') = ''
			AND t.story_points IS NULL
		  ))
		ORDER BY t.position ASC, t.due_at ASC NULLS LAST, t.created_at DESC
	`, groupID, canViewJira)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list tasks"})
	}
	defer rows.Close()

	tasks := []TaskDTO{}
	for rows.Next() {
		t, err := scanTaskRow(rows)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		tasks = append(tasks, t)
	}
	return c.JSON(fiber.Map{"tasks": tasks})
}

// CreateTask creates an issue/task, allocates a sequential key, links sprint/parent/dependencies, and schedules reminders.
func (e *Env) CreateTask(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	acc, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.HasAny(acc.Permissions, rbac.PermManageTasks|rbac.PermManageJira, isOwner) {
		return handleRBACErr(c, rbac.ErrForbidden)
	}

	var body struct {
		Title           string     `json:"title"`
		Description     string     `json:"description"`
		IssueType       string     `json:"issue_type"`
		Status          string     `json:"status"`
		Priority        string     `json:"priority"`
		StoryPoints     *int       `json:"story_points"`
		SprintID        *string    `json:"sprint_id"`
		ParentTaskID    *string    `json:"parent_task_id"`
		ExternalJiraKey string     `json:"external_jira_key"`
		ExternalJiraURL string     `json:"external_jira_url"`
		DueAt           *time.Time `json:"due_at"`
		RecurrenceRule  string     `json:"recurrence_rule"`
		Tags            []string   `json:"tags"`
		AssigneeIDs     []string   `json:"assignee_ids"`
		BlockedByIDs    []string   `json:"blocked_by_ids"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "issue title is required"})
	}
	if body.IssueType == "" {
		body.IssueType = "task"
	}
	if !isValidIssueType(body.IssueType) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "issue_type must be epic, story, task, bug, or subtask"})
	}
	if body.Status == "" {
		body.Status = "todo"
	}
	if !isValidTaskStatus(body.Status) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid task status"})
	}
	if body.Priority == "" {
		body.Priority = "medium"
	}
	if !isValidTaskPriority(body.Priority) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid task priority"})
	}
	if err := validateStoryPoints(body.StoryPoints); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	extKey, extURL, err := validateExternalJiraFields(body.ExternalJiraKey, body.ExternalJiraURL)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	rec := strings.TrimSpace(body.RecurrenceRule)
	if !isValidRecurrence(rec) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "recurrence_rule must be daily, weekly, monthly, or empty"})
	}
	normalizeOptionalUUIDs(&body.SprintID, &body.ParentTaskID)
	if touchesJiraIssueFields(body.IssueType, body.SprintID, body.StoryPoints, extKey, extURL) && !rbac.Has(acc.Permissions, rbac.PermManageJira, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Manage Jira Sprints & Sync permission required for Jira issues"})
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	if err := verifyOptionalTaskRefs(c.Context(), tx, groupID, "", body.SprintID, body.ParentTaskID); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	code, err := nextGroupTaskCode(c.Context(), tx, groupID)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "work group not found"})
	}

	tagsJSON, _ := json.Marshal(body.Tags)
	if body.Tags == nil {
		tagsJSON = []byte("[]")
	}

	var createdID string
	err = tx.QueryRow(c.Context(), `
		INSERT INTO tasks (
			work_group_id, code, title, description, issue_type, status, priority,
			story_points, sprint_id, parent_task_id, reporter_id,
			external_jira_key, external_jira_url, due_at, recurrence_rule, tags, created_by
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $11)
		RETURNING id
	`, groupID, code, title, strings.TrimSpace(body.Description), body.IssueType, body.Status, body.Priority,
		body.StoryPoints, body.SprintID, body.ParentTaskID, uid, extKey, extURL,
		body.DueAt, rec, tagsJSON).Scan(&createdID)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid task fields"})
	}

	type assignedNotif struct {
		ID        string
		UserID    string
		Body      string
		Link      string
		CreatedAt time.Time
	}
	var pendingNotifs []assignedNotif

	assignedList := []string{}
	for _, assigneeID := range body.AssigneeIDs {
		if assigneeID == "" {
			continue
		}
		_, err := tx.Exec(c.Context(), `
			INSERT INTO task_assignees (task_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING
		`, createdID, assigneeID)
		if err == nil {
			assignedList = append(assignedList, assigneeID)
			nBody := fmt.Sprintf("You were assigned [%s] %s", code, title)
			nLink := fmt.Sprintf("/groups/%s/tasks?task=%s", groupID, createdID)
			var nID string
			var nCreated time.Time
			if tx.QueryRow(c.Context(), `
				INSERT INTO notifications (user_id, kind, title, body, link)
				VALUES ($1, 'task_assigned', 'Assigned to Issue', $2, $3)
				RETURNING id, created_at
			`, assigneeID, nBody, nLink).Scan(&nID, &nCreated) == nil {
				pendingNotifs = append(pendingNotifs, assignedNotif{nID, assigneeID, nBody, nLink, nCreated})
			}
		}
	}

	for _, depID := range body.BlockedByIDs {
		if depID == "" || depID == createdID {
			continue
		}
		_, _ = tx.Exec(c.Context(), `
			INSERT INTO task_dependencies (task_id, depends_on_task_id)
			SELECT $1, id FROM tasks WHERE id = $2 AND work_group_id = $3 AND deleted_at IS NULL
			ON CONFLICT DO NOTHING
		`, createdID, depID, groupID)
	}

	scheduleDefaultReminder(c.Context(), tx, createdID, assignedList, uid, body.DueAt)

	t, err := fetchTaskDTOByID(c.Context(), tx, createdID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to load created issue"})
	}

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	if e.Hub != nil {
		for _, n := range pendingNotifs {
			e.Hub.BroadcastUser(n.UserID, "notification.created", "", map[string]any{
				"id":         n.ID,
				"kind":       "task_assigned",
				"title":      "Assigned to Issue",
				"body":       n.Body,
				"link":       n.Link,
				"read_at":    nil,
				"created_at": n.CreatedAt,
			})
		}
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "task.created",
		TargetType:  "task",
		TargetID:    t.ID,
		Metadata:    map[string]any{"code": t.Code, "title": t.Title, "issue_type": t.IssueType},
		IPAddress:   c.IP(),
	})

	e.fireAutomations(groupID, "task.created", map[string]string{
		"task_code": t.Code,
		"title":     fmt.Sprintf("[%s] %s", t.Code, t.Title),
		"status":    t.Status,
		"priority":  t.Priority,
	}, []string{t.Code})

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"task": t})
}

// UpdateTask updates issue fields, sprint/parent links, points, status, assignees, dependencies, and spawns recurring follow-ups.
func (e *Env) UpdateTask(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	taskID := c.Params("taskId")
	acc, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.HasAny(acc.Permissions, rbac.PermManageTasks|rbac.PermManageJira, isOwner) {
		return handleRBACErr(c, rbac.ErrForbidden)
	}

	var body struct {
		Title            *string    `json:"title"`
		Description      *string    `json:"description"`
		IssueType        *string    `json:"issue_type"`
		Status           *string    `json:"status"`
		Priority         *string    `json:"priority"`
		StoryPoints      *int       `json:"story_points"`
		ClearStoryPoints bool       `json:"clear_story_points"`
		SprintID         *string    `json:"sprint_id"`
		ClearSprintID    bool       `json:"clear_sprint_id"`
		ParentTaskID     *string    `json:"parent_task_id"`
		ClearParentID    bool       `json:"clear_parent_task_id"`
		ExternalJiraKey  *string    `json:"external_jira_key"`
		ExternalJiraURL  *string    `json:"external_jira_url"`
		Position         *int       `json:"position"`
		DueAt            *time.Time `json:"due_at"`
		ClearDueAt       bool       `json:"clear_due_at"`
		RecurrenceRule   *string    `json:"recurrence_rule"`
		Tags             []string   `json:"tags"`
		HasTags          bool       `json:"has_tags"`
		AssigneeIDs      []string   `json:"assignee_ids"`
		HasAssignees     bool       `json:"has_assignees"`
		BlockedByIDs     []string   `json:"blocked_by_ids"`
		HasDependencies  bool       `json:"has_dependencies"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	if body.IssueType != nil && !isValidIssueType(*body.IssueType) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid issue_type"})
	}
	if body.Status != nil && !isValidTaskStatus(*body.Status) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid task status"})
	}
	if body.Priority != nil && !isValidTaskPriority(*body.Priority) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid task priority"})
	}
	if err := validateStoryPoints(body.StoryPoints); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	if body.RecurrenceRule != nil && !isValidRecurrence(strings.TrimSpace(*body.RecurrenceRule)) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid recurrence_rule"})
	}
	var extKeyPtr, extURLPtr *string
	if body.ExternalJiraKey != nil || body.ExternalJiraURL != nil {
		kRaw := ""
		uRaw := ""
		if body.ExternalJiraKey != nil {
			kRaw = *body.ExternalJiraKey
		}
		if body.ExternalJiraURL != nil {
			uRaw = *body.ExternalJiraURL
		}
		kClean, uClean, err := validateExternalJiraFields(kRaw, uRaw)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
		}
		if body.ExternalJiraKey != nil {
			extKeyPtr = &kClean
		}
		if body.ExternalJiraURL != nil {
			extURLPtr = &uClean
		}
	}
	normalizeOptionalUUIDs(&body.SprintID, &body.ParentTaskID)
	if body.SprintID != nil && *body.SprintID == "" {
		body.ClearSprintID = true
		body.SprintID = nil
	}
	if body.ParentTaskID != nil && *body.ParentTaskID == "" {
		body.ClearParentID = true
		body.ParentTaskID = nil
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	var prevStatus, prevIssueType, prevExtKey, prevExtURL string
	var prevSprintID *string
	var prevPoints *int
	if err := tx.QueryRow(c.Context(), `
		SELECT status, issue_type, sprint_id::text, story_points, COALESCE(external_jira_key, ''), COALESCE(external_jira_url, '')
		FROM tasks WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, taskID, groupID).Scan(&prevStatus, &prevIssueType, &prevSprintID, &prevPoints, &prevExtKey, &prevExtURL); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "task not found"})
	}

	wantsJiraChange := body.ClearSprintID || body.ClearStoryPoints || extKeyPtr != nil || extURLPtr != nil ||
		(body.IssueType != nil && (*body.IssueType == "epic" || *body.IssueType == "story" || *body.IssueType == "bug")) ||
		(body.SprintID != nil && *body.SprintID != "") ||
		body.StoryPoints != nil
	existingIsJira := touchesJiraIssueFields(prevIssueType, prevSprintID, prevPoints, prevExtKey, prevExtURL)
	if (wantsJiraChange || existingIsJira) && !rbac.Has(acc.Permissions, rbac.PermManageJira, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Manage Jira permission required for Jira issues"})
	}

	if err := verifyOptionalTaskRefs(c.Context(), tx, groupID, taskID, body.SprintID, body.ParentTaskID); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	var tagsPtr *[]byte
	if body.HasTags {
		b, _ := json.Marshal(body.Tags)
		if body.Tags == nil {
			b = []byte("[]")
		}
		tagsPtr = &b
	}

	cmd, err := tx.Exec(c.Context(), `
		UPDATE tasks
		SET title             = COALESCE(NULLIF(TRIM($3), ''), title),
		    description       = COALESCE($4, description),
		    issue_type        = COALESCE($5, issue_type),
		    status            = COALESCE($6, status),
		    priority          = COALESCE($7, priority),
		    story_points      = CASE WHEN $8 THEN NULL ELSE COALESCE($9, story_points) END,
		    sprint_id         = CASE WHEN $10 THEN NULL ELSE COALESCE($11, sprint_id) END,
		    parent_task_id    = CASE WHEN $12 THEN NULL ELSE COALESCE($13, parent_task_id) END,
		    external_jira_key = COALESCE($14, external_jira_key),
		    external_jira_url = COALESCE($15, external_jira_url),
		    position          = COALESCE($16, position),
		    due_at            = CASE WHEN $17 THEN NULL ELSE COALESCE($18, due_at) END,
		    recurrence_rule   = COALESCE($19, recurrence_rule),
		    tags              = COALESCE($20::jsonb, tags),
		    updated_at        = NOW()
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, taskID, groupID, body.Title, body.Description, body.IssueType, body.Status, body.Priority,
		body.ClearStoryPoints, body.StoryPoints,
		body.ClearSprintID, body.SprintID,
		body.ClearParentID, body.ParentTaskID,
		extKeyPtr, extURLPtr,
		body.Position, body.ClearDueAt, body.DueAt, body.RecurrenceRule, tagsPtr)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "could not update task"})
	}

	if body.HasAssignees {
		_, _ = tx.Exec(c.Context(), `DELETE FROM task_assignees WHERE task_id = $1`, taskID)
		for _, aid := range body.AssigneeIDs {
			if aid != "" {
				_, _ = tx.Exec(c.Context(), `INSERT INTO task_assignees (task_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, taskID, aid)
			}
		}
	}
	if body.HasDependencies {
		_, _ = tx.Exec(c.Context(), `DELETE FROM task_dependencies WHERE task_id = $1`, taskID)
		for _, depID := range body.BlockedByIDs {
			if depID != "" && depID != taskID {
				_, _ = tx.Exec(c.Context(), `
					INSERT INTO task_dependencies (task_id, depends_on_task_id)
					SELECT $1, id FROM tasks WHERE id = $2 AND work_group_id = $3 AND deleted_at IS NULL
					ON CONFLICT DO NOTHING
				`, taskID, depID, groupID)
			}
		}
	}

	t, err := fetchTaskDTOByID(c.Context(), tx, taskID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to load updated issue"})
	}

	// If a recurring task just transitioned to "done", spawn the next occurrence cleanly.
	var spawnedTask *TaskDTO
	if prevStatus != "done" && t.Status == "done" && t.RecurrenceRule != "" {
		nextDue := computeNextDue(t.DueAt, t.RecurrenceRule)
		if nextCode, err := nextGroupTaskCode(c.Context(), tx, groupID); err == nil {
			tagsJSON, _ := json.Marshal(t.Tags)
			var nextID string
			err = tx.QueryRow(c.Context(), `
				INSERT INTO tasks (work_group_id, code, title, description, issue_type, status, priority, story_points, sprint_id, parent_task_id, reporter_id, due_at, recurrence_rule, tags, created_by)
				VALUES ($1, $2, $3, $4, $5, 'todo', $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $10)
				RETURNING id
			`, groupID, nextCode, t.Title, t.Description, t.IssueType, t.Priority, t.StoryPoints, t.SprintID, t.ParentTaskID, uid, nextDue, t.RecurrenceRule, tagsJSON).Scan(&nextID)
			if err == nil {
				for _, aid := range t.AssigneeIDs {
					_, _ = tx.Exec(c.Context(), `INSERT INTO task_assignees (task_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, nextID, aid)
				}
				scheduleDefaultReminder(c.Context(), tx, nextID, t.AssigneeIDs, uid, nextDue)
				if nextT, err := fetchTaskDTOByID(c.Context(), tx, nextID); err == nil {
					spawnedTask = &nextT
				}
			}
		}
	}

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}
	if prevStatus != t.Status {
		e.fireAutomations(groupID, "task.status_changed", map[string]string{
			"task_code": t.Code,
			"title":     fmt.Sprintf("[%s] %s", t.Code, t.Title),
			"status":    t.Status,
			"priority":  t.Priority,
		}, []string{t.Code})
	}
	if t.ExternalJiraKey != "" {
		go e.tryAutoPushTask(groupID, t)
	}
	return c.JSON(fiber.Map{"task": t, "spawned_recurring_task": spawnedTask})
}

func computeNextDue(current *time.Time, rule string) *time.Time {
	base := time.Now().UTC()
	if current != nil {
		base = *current
	}
	var next time.Time
	switch rule {
	case "daily":
		next = base.AddDate(0, 0, 1)
	case "weekly":
		next = base.AddDate(0, 0, 7)
	case "monthly":
		next = base.AddDate(0, 1, 0)
	default:
		return nil
	}
	return &next
}

func scheduleDefaultReminder(ctx context.Context, tx pgx.Tx, taskID string, assignees []string, fallbackUID string, dueAt *time.Time) {
	if dueAt == nil {
		return
	}
	remindAt := dueAt.Add(-1 * time.Hour)
	if remindAt.Before(time.Now().UTC()) {
		remindAt = *dueAt
	}
	targets := assignees
	if len(targets) == 0 {
		targets = []string{fallbackUID}
	}
	for _, targetUID := range targets {
		_, _ = tx.Exec(ctx, `
			INSERT INTO task_reminders (task_id, user_id, remind_at, channel)
			VALUES ($1, $2, $3, 'in_app')
		`, taskID, targetUID, remindAt)
	}
}

// DeleteTask soft-deletes a task into the 30-day Trash Bin.
func (e *Env) DeleteTask(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	taskID := c.Params("taskId")
	acc, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.HasAny(acc.Permissions, rbac.PermManageTasks|rbac.PermManageJira, isOwner) {
		return handleRBACErr(c, rbac.ErrForbidden)
	}
	canManageJira := rbac.Has(acc.Permissions, rbac.PermManageJira, isOwner)

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE tasks SET deleted_at = NOW()
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
		  AND ($3::boolean OR (
			issue_type IN ('task', 'subtask')
			AND sprint_id IS NULL
			AND COALESCE(external_jira_key, '') = ''
			AND story_points IS NULL
		  ))
	`, taskID, groupID, canManageJira)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "task not found"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "task.trashed",
		TargetType:  "task",
		TargetID:    taskID,
		IPAddress:   c.IP(),
	})
	return c.JSON(fiber.Map{"trashed": true})
}

// ListTrashTasks returns soft-deleted tasks recoverable within 30 days.
func (e *Env) ListTrashTasks(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	acc, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.HasAny(acc.Permissions, rbac.PermViewTasks|rbac.PermViewJira, isOwner) {
		return handleRBACErr(c, rbac.ErrForbidden)
	}
	canViewJira := rbac.Has(acc.Permissions, rbac.PermViewJira, isOwner)

	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, code, title, status, priority, deleted_at
		FROM tasks
		WHERE work_group_id = $1 AND deleted_at IS NOT NULL
		  AND ($2::boolean OR (
			issue_type IN ('task', 'subtask')
			AND sprint_id IS NULL
			AND COALESCE(external_jira_key, '') = ''
			AND story_points IS NULL
		  ))
		ORDER BY deleted_at DESC
	`, groupID, canViewJira)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list trashed tasks"})
	}
	defer rows.Close()

	type trashTaskDTO struct {
		ID        string     `json:"id"`
		Code      string     `json:"code"`
		Title     string     `json:"title"`
		Status    string     `json:"status"`
		Priority  string     `json:"priority"`
		DeletedAt *time.Time `json:"deleted_at"`
	}
	items := []trashTaskDTO{}
	for rows.Next() {
		var tt trashTaskDTO
		if err := rows.Scan(&tt.ID, &tt.Code, &tt.Title, &tt.Status, &tt.Priority, &tt.DeletedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		items = append(items, tt)
	}
	return c.JSON(fiber.Map{"tasks": items})
}

// RestoreTask restores a soft-deleted task from the 30-day Trash Bin.
func (e *Env) RestoreTask(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	taskID := c.Params("taskId")
	acc, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.HasAny(acc.Permissions, rbac.PermManageTasks|rbac.PermManageJira, isOwner) {
		return handleRBACErr(c, rbac.ErrForbidden)
	}
	canManageJira := rbac.Has(acc.Permissions, rbac.PermManageJira, isOwner)

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE tasks SET deleted_at = NULL, updated_at = NOW()
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NOT NULL
		  AND ($3::boolean OR (
			issue_type IN ('task', 'subtask')
			AND sprint_id IS NULL
			AND COALESCE(external_jira_key, '') = ''
			AND story_points IS NULL
		  ))
	`, taskID, groupID, canManageJira)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "trashed task not found"})
	}
	return c.JSON(fiber.Map{"restored": true})
}

// AddReminder schedules a custom deadline reminder for the authenticated user on a task.
func (e *Env) AddReminder(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	taskID := c.Params("taskId")
	acc, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.HasAny(acc.Permissions, rbac.PermViewTasks|rbac.PermViewJira, isOwner) {
		return handleRBACErr(c, rbac.ErrForbidden)
	}

	var body struct {
		RemindAt time.Time `json:"remind_at"`
		Channel  string    `json:"channel"`
	}
	if err := c.BodyParser(&body); err != nil || body.RemindAt.IsZero() {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "remind_at ISO timestamp is required"})
	}
	if body.Channel == "" {
		body.Channel = "in_app"
	}
	switch body.Channel {
	case "in_app", "email", "push":
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "channel must be in_app, email, or push"})
	}

	var id string
	err = e.Pool.QueryRow(c.Context(), `
		INSERT INTO task_reminders (task_id, user_id, remind_at, channel)
		SELECT id, $2, $3, $4 FROM tasks WHERE id = $1 AND work_group_id = $5 AND deleted_at IS NULL
		RETURNING id
	`, taskID, uid, body.RemindAt, body.Channel, groupID).Scan(&id)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "task not found or invalid channel"})
	}
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"reminder_id": id})
}

// ListNotifications returns the authenticated user's unified notification inbox.
func (e *Env) ListNotifications(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, kind, title, body, link, read_at, created_at
		FROM notifications
		WHERE user_id = $1
		ORDER BY created_at DESC
		LIMIT 50
	`, uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list notifications"})
	}
	defer rows.Close()

	type notifDTO struct {
		ID        string     `json:"id"`
		Kind      string     `json:"kind"`
		Title     string     `json:"title"`
		Body      string     `json:"body"`
		Link      string     `json:"link"`
		ReadAt    *time.Time `json:"read_at"`
		CreatedAt time.Time  `json:"created_at"`
	}
	items := []notifDTO{}
	for rows.Next() {
		var n notifDTO
		if err := rows.Scan(&n.ID, &n.Kind, &n.Title, &n.Body, &n.Link, &n.ReadAt, &n.CreatedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		items = append(items, n)
	}
	return c.JSON(fiber.Map{"notifications": items})
}

// MarkNotificationRead marks one or all notifications as read.
func (e *Env) MarkNotificationRead(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	notifID := c.Params("notificationId")
	if notifID == "all" {
		_, _ = e.Pool.Exec(c.Context(), `UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL`, uid)
	} else {
		_, _ = e.Pool.Exec(c.Context(), `UPDATE notifications SET read_at = NOW() WHERE id = $1 AND user_id = $2`, notifID, uid)
	}
	return c.JSON(fiber.Map{"ok": true})
}
