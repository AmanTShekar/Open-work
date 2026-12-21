package handlers

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

// SprintDTO represents an Agile Sprint with computed issue and story point metrics.
type SprintDTO struct {
	ID          string     `json:"id"`
	WorkGroupID string     `json:"work_group_id"`
	Name        string     `json:"name"`
	Goal        string     `json:"goal"`
	Status      string     `json:"status"`
	StartDate   *time.Time `json:"start_date"`
	EndDate     *time.Time `json:"end_date"`
	CreatedAt   time.Time  `json:"created_at"`
	CompletedAt *time.Time `json:"completed_at"`
	IssueCount  int        `json:"issue_count"`
	DoneCount   int        `json:"done_count"`
	TotalPoints int        `json:"total_points"`
	DonePoints  int        `json:"done_points"`
}

// TaskCommentDTO represents a Jira-style comment on an issue/task.
type TaskCommentDTO struct {
	ID             string    `json:"id"`
	TaskID         string    `json:"task_id"`
	AuthorID       *string   `json:"author_id"`
	AuthorUsername string    `json:"author_username"`
	AuthorName     string    `json:"author_name"`
	Body           string    `json:"body"`
	CreatedAt      time.Time `json:"created_at"`
}

func (e *Env) ListSprints(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewJira); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT s.id, s.work_group_id, s.name, s.goal, s.status,
		       s.start_date, s.end_date, s.created_at, s.completed_at,
		       (SELECT COUNT(*)::int FROM tasks t WHERE t.sprint_id = s.id AND t.deleted_at IS NULL) AS issue_count,
		       (SELECT COUNT(*)::int FROM tasks t WHERE t.sprint_id = s.id AND t.deleted_at IS NULL AND t.status = 'done') AS done_count,
		       COALESCE((SELECT SUM(COALESCE(t.story_points, 0))::int FROM tasks t WHERE t.sprint_id = s.id AND t.deleted_at IS NULL), 0) AS total_points,
		       COALESCE((SELECT SUM(COALESCE(t.story_points, 0))::int FROM tasks t WHERE t.sprint_id = s.id AND t.deleted_at IS NULL AND t.status = 'done'), 0) AS done_points
		FROM sprints s
		WHERE s.work_group_id = $1
		ORDER BY
		    CASE s.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END,
		    COALESCE(s.completed_at, s.created_at) DESC
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list sprints"})
	}
	defer rows.Close()

	sprints := []SprintDTO{}
	for rows.Next() {
		var s SprintDTO
		if err := rows.Scan(
			&s.ID, &s.WorkGroupID, &s.Name, &s.Goal, &s.Status,
			&s.StartDate, &s.EndDate, &s.CreatedAt, &s.CompletedAt,
			&s.IssueCount, &s.DoneCount, &s.TotalPoints, &s.DonePoints,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		sprints = append(sprints, s)
	}
	return c.JSON(fiber.Map{"sprints": sprints})
}

func (e *Env) CreateSprint(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageJira); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Name      string     `json:"name"`
		Goal      string     `json:"goal"`
		StartDate *time.Time `json:"start_date"`
		EndDate   *time.Time `json:"end_date"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		var count int
		_ = e.Pool.QueryRow(c.Context(), `SELECT COUNT(*)::int FROM sprints WHERE work_group_id = $1`, groupID).Scan(&count)
		name = fmt.Sprintf("Sprint %d", count+1)
	}

	var s SprintDTO
	err := e.Pool.QueryRow(c.Context(), `
		INSERT INTO sprints (work_group_id, name, goal, start_date, end_date, created_by)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, work_group_id, name, goal, status, start_date, end_date, created_at, completed_at
	`, groupID, name, strings.TrimSpace(body.Goal), body.StartDate, body.EndDate, uid).Scan(
		&s.ID, &s.WorkGroupID, &s.Name, &s.Goal, &s.Status,
		&s.StartDate, &s.EndDate, &s.CreatedAt, &s.CompletedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create sprint"})
	}
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"sprint": s})
}

func (e *Env) UpdateSprint(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	sprintID := c.Params("sprintId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageJira); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Name      *string    `json:"name"`
		Goal      *string    `json:"goal"`
		StartDate *time.Time `json:"start_date"`
		EndDate   *time.Time `json:"end_date"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}

	var s SprintDTO
	err := e.Pool.QueryRow(c.Context(), `
		UPDATE sprints
		SET name       = COALESCE(NULLIF(TRIM($3), ''), name),
		    goal       = COALESCE($4, goal),
		    start_date = COALESCE($5, start_date),
		    end_date   = COALESCE($6, end_date)
		WHERE id = $1 AND work_group_id = $2
		RETURNING id, work_group_id, name, goal, status, start_date, end_date, created_at, completed_at
	`, sprintID, groupID, body.Name, body.Goal, body.StartDate, body.EndDate).Scan(
		&s.ID, &s.WorkGroupID, &s.Name, &s.Goal, &s.Status,
		&s.StartDate, &s.EndDate, &s.CreatedAt, &s.CompletedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "sprint not found"})
	}
	return c.JSON(fiber.Map{"sprint": s})
}

func (e *Env) StartSprint(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	sprintID := c.Params("sprintId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageJira); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Goal      *string    `json:"goal"`
		StartDate *time.Time `json:"start_date"`
		EndDate   *time.Time `json:"end_date"`
	}
	_ = c.BodyParser(&body)

	var hasOtherActive bool
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT EXISTS(SELECT 1 FROM sprints WHERE work_group_id = $1 AND status = 'active' AND id <> $2)
	`, groupID, sprintID).Scan(&hasOtherActive); err == nil && hasOtherActive {
		return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "Another sprint is already active. Complete it before starting a new sprint."})
	}

	var s SprintDTO
	err := e.Pool.QueryRow(c.Context(), `
		UPDATE sprints
		SET status     = 'active',
		    goal       = COALESCE($3, goal),
		    start_date = COALESCE($4, start_date, NOW()),
		    end_date   = COALESCE($5, end_date, NOW() + INTERVAL '14 days')
		WHERE id = $1 AND work_group_id = $2 AND status <> 'completed'
		RETURNING id, work_group_id, name, goal, status, start_date, end_date, created_at, completed_at
	`, sprintID, groupID, body.Goal, body.StartDate, body.EndDate).Scan(
		&s.ID, &s.WorkGroupID, &s.Name, &s.Goal, &s.Status,
		&s.StartDate, &s.EndDate, &s.CreatedAt, &s.CompletedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "planned sprint not found"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID: uid, WorkGroupID: groupID, Action: "sprint.started", TargetType: "sprint", TargetID: s.ID,
		Metadata: map[string]any{"name": s.Name}, IPAddress: c.IP(),
	})
	return c.JSON(fiber.Map{"sprint": s})
}

func (e *Env) CompleteSprint(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	sprintID := c.Params("sprintId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageJira); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		MoveIncompleteTo *string `json:"move_incomplete_to"` // empty/nil -> backlog NULL; sprint UUID -> move to target planned sprint
	}
	_ = c.BodyParser(&body)
	normalizeOptionalUUIDs(&body.MoveIncompleteTo)

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	if body.MoveIncompleteTo != nil && *body.MoveIncompleteTo != "" {
		if *body.MoveIncompleteTo == sprintID {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "cannot roll unfinished issues into the same completing sprint"})
		}
		var ok bool
		if err := tx.QueryRow(c.Context(), `SELECT EXISTS(SELECT 1 FROM sprints WHERE id = $1 AND work_group_id = $2 AND status <> 'completed')`, *body.MoveIncompleteTo, groupID).Scan(&ok); err != nil || !ok {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "target sprint not found"})
		}
	}

	var s SprintDTO
	err = tx.QueryRow(c.Context(), `
		UPDATE sprints
		SET status = 'completed', completed_at = NOW()
		WHERE id = $1 AND work_group_id = $2 AND status = 'active'
		RETURNING id, work_group_id, name, goal, status, start_date, end_date, created_at, completed_at
	`, sprintID, groupID).Scan(
		&s.ID, &s.WorkGroupID, &s.Name, &s.Goal, &s.Status,
		&s.StartDate, &s.EndDate, &s.CreatedAt, &s.CompletedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "active sprint not found"})
	}

	cmd, _ := tx.Exec(c.Context(), `
		UPDATE tasks
		SET sprint_id = $3, updated_at = NOW()
		WHERE sprint_id = $1 AND work_group_id = $2 AND deleted_at IS NULL AND status <> 'done'
	`, sprintID, groupID, body.MoveIncompleteTo)
	movedCount := cmd.RowsAffected()

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID: uid, WorkGroupID: groupID, Action: "sprint.completed", TargetType: "sprint", TargetID: s.ID,
		Metadata: map[string]any{"name": s.Name, "rolled_over_issues": movedCount}, IPAddress: c.IP(),
	})
	return c.JSON(fiber.Map{"sprint": s, "moved_incomplete_count": movedCount})
}

func (e *Env) DeleteSprint(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	sprintID := c.Params("sprintId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageJira); err != nil {
		return handleRBACErr(c, err)
	}

	var status string
	if err := e.Pool.QueryRow(c.Context(), `SELECT status FROM sprints WHERE id = $1 AND work_group_id = $2`, sprintID, groupID).Scan(&status); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "sprint not found"})
	}
	if status == "active" {
		return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "complete the active sprint before deleting it"})
	}

	_, _ = e.Pool.Exec(c.Context(), `DELETE FROM sprints WHERE id = $1 AND work_group_id = $2`, sprintID, groupID)
	return c.JSON(fiber.Map{"deleted": true})
}

func (e *Env) ListTaskComments(c *fiber.Ctx) error {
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

	rows, err := e.Pool.Query(c.Context(), `
		SELECT tc.id, tc.task_id, tc.author_id, COALESCE(u.username, 'deleted'), COALESCE(u.display_name, 'Deleted User'),
		       tc.body, tc.created_at
		FROM task_comments tc
		JOIN tasks t ON t.id = tc.task_id
		LEFT JOIN users u ON u.id = tc.author_id
		WHERE tc.task_id = $1 AND t.work_group_id = $2 AND t.deleted_at IS NULL AND tc.deleted_at IS NULL
		ORDER BY tc.created_at ASC
	`, taskID, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to load comments"})
	}
	defer rows.Close()

	comments := []TaskCommentDTO{}
	for rows.Next() {
		var cm TaskCommentDTO
		if err := rows.Scan(&cm.ID, &cm.TaskID, &cm.AuthorID, &cm.AuthorUsername, &cm.AuthorName, &cm.Body, &cm.CreatedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		comments = append(comments, cm)
	}
	return c.JSON(fiber.Map{"comments": comments})
}

func (e *Env) CreateTaskComment(c *fiber.Ctx) error {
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
		Body string `json:"body"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	text := strings.TrimSpace(body.Body)
	if text == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "comment body is required"})
	}

	var tCode, tTitle string
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT code, title FROM tasks WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, taskID, groupID).Scan(&tCode, &tTitle); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "issue not found"})
	}

	var cm TaskCommentDTO
	err = e.Pool.QueryRow(c.Context(), `
		WITH ins AS (
			INSERT INTO task_comments (task_id, author_id, body)
			VALUES ($1, $2, $3)
			RETURNING id, task_id, author_id, body, created_at
		)
		SELECT ins.id, ins.task_id, ins.author_id, COALESCE(u.username, ''), COALESCE(u.display_name, ''), ins.body, ins.created_at
		FROM ins LEFT JOIN users u ON u.id = ins.author_id
	`, taskID, uid, text).Scan(
		&cm.ID, &cm.TaskID, &cm.AuthorID, &cm.AuthorUsername, &cm.AuthorName, &cm.Body, &cm.CreatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to save comment"})
	}

	// Notify assignees (except commenter) in real time
	aRows, err := e.Pool.Query(c.Context(), `SELECT user_id::text FROM task_assignees WHERE task_id = $1 AND user_id <> $2`, taskID, uid)
	if err == nil {
		var notifyUIDs []string
		for aRows.Next() {
			var aid string
			if aRows.Scan(&aid) == nil {
				notifyUIDs = append(notifyUIDs, aid)
			}
		}
		aRows.Close()
		for _, targetUID := range notifyUIDs {
			nBody := fmt.Sprintf("@%s commented on [%s] %s", cm.AuthorUsername, tCode, tTitle)
			nLink := fmt.Sprintf("/groups/%s/tasks?task=%s", groupID, taskID)
			var nID string
			var nCreated time.Time
			if e.Pool.QueryRow(c.Context(), `
				INSERT INTO notifications (user_id, kind, title, body, link)
				VALUES ($1, 'task_comment', 'Issue Comment', $2, $3)
				RETURNING id, created_at
			`, targetUID, nBody, nLink).Scan(&nID, &nCreated) == nil && e.Hub != nil {
				e.Hub.BroadcastUser(targetUID, "notification.created", "", map[string]any{
					"id": nID, "kind": "task_comment", "title": "Issue Comment", "body": nBody, "link": nLink, "created_at": nCreated,
				})
			}
		}
	}

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"comment": cm})
}

func (e *Env) DeleteTaskComment(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	taskID := c.Params("taskId")
	commentID := c.Params("commentId")
	acc, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	canManage := rbac.HasAny(acc.Permissions, rbac.PermManageTasks|rbac.PermManageJira, isOwner)
	if !canManage && !rbac.HasAny(acc.Permissions, rbac.PermViewTasks|rbac.PermViewJira, isOwner) {
		return handleRBACErr(c, rbac.ErrForbidden)
	}

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE task_comments tc
		SET deleted_at = NOW()
		FROM tasks t
		WHERE tc.id = $1 AND tc.task_id = $2 AND t.id = tc.task_id AND t.work_group_id = $3
		  AND tc.deleted_at IS NULL
		  AND ($4::boolean OR tc.author_id = $5)
	`, commentID, taskID, groupID, canManage, uid)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "comment not found or forbidden"})
	}
	return c.JSON(fiber.Map{"deleted": true})
}

type jiraImportRow struct {
	Title           string
	Description     string
	IssueType       string
	Status          string
	Priority        string
	StoryPoints     *int
	ExternalJiraKey string
	Tags            []string
}

func normalizeJiraIssueType(raw string) string {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case "epic":
		return "epic"
	case "story", "user story":
		return "story"
	case "bug", "defect", "incident":
		return "bug"
	case "subtask", "sub-task":
		return "subtask"
	default:
		return "task"
	}
}

func normalizeJiraStatus(raw string) string {
	s := strings.TrimSpace(strings.ToLower(raw))
	switch {
	case strings.Contains(s, "backlog"):
		return "backlog"
	case strings.Contains(s, "progress"), strings.Contains(s, "doing"), strings.Contains(s, "dev"):
		return "in_progress"
	case strings.Contains(s, "review"), strings.Contains(s, "qa"), strings.Contains(s, "test"):
		return "in_review"
	case strings.Contains(s, "done"), strings.Contains(s, "closed"), strings.Contains(s, "resolved"):
		return "done"
	default:
		return "todo"
	}
}

func normalizeJiraPriority(raw string) string {
	p := strings.TrimSpace(strings.ToLower(raw))
	switch {
	case strings.Contains(p, "highest"), strings.Contains(p, "urgent"), strings.Contains(p, "critical"), strings.Contains(p, "blocker"):
		return "urgent"
	case strings.Contains(p, "high"), strings.Contains(p, "major"):
		return "high"
	case strings.Contains(p, "low"), strings.Contains(p, "minor"), strings.Contains(p, "trivial"):
		return "low"
	default:
		return "medium"
	}
}

func parseJiraCSV(raw string) ([]jiraImportRow, error) {
	cleaned := strings.TrimPrefix(raw, "\uFEFF")
	r := csv.NewReader(strings.NewReader(cleaned))
	r.FieldsPerRecord = -1
	r.LazyQuotes = true

	headers, err := r.Read()
	if err != nil {
		return nil, errors.New("empty or invalid CSV header")
	}

	colIdx := map[string]int{}
	for i, h := range headers {
		norm := strings.TrimSpace(strings.ToLower(h))
		if _, exists := colIdx[norm]; !exists {
			colIdx[norm] = i
		}
	}

	findCol := func(names ...string) int {
		for _, n := range names {
			if idx, ok := colIdx[n]; ok {
				return idx
			}
		}
		return -1
	}

	sumIdx := findCol("summary", "title", "issue summary")
	if sumIdx < 0 {
		return nil, errors.New("CSV must contain a Summary or Title column")
	}
	descIdx := findCol("description", "details")
	typeIdx := findCol("issue type", "issuetype", "type")
	keyIdx := findCol("issue key", "key", "external key")
	statIdx := findCol("status", "state")
	prioIdx := findCol("priority")
	ptsIdx := findCol("story points", "custom field (story points)", "story_points", "points")
	lblIdx := findCol("labels", "tags")

	var out []jiraImportRow
	for {
		rec, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			continue
		}
		cell := func(idx int) string {
			if idx < 0 || idx >= len(rec) {
				return ""
			}
			return strings.TrimSpace(rec[idx])
		}

		title := cell(sumIdx)
		if title == "" {
			continue
		}

		var pts *int
		if pRaw := cell(ptsIdx); pRaw != "" {
			if f, err := strconv.ParseFloat(pRaw, 64); err == nil {
				n := int(f)
				if n >= 0 && n <= 100 {
					pts = &n
				}
			}
		}

		var tags []string
		if lRaw := cell(lblIdx); lRaw != "" {
			for _, part := range strings.FieldsFunc(lRaw, func(r rune) bool { return r == ',' || r == ';' || r == ' ' }) {
				if p := strings.TrimSpace(part); p != "" {
					tags = append(tags, p)
				}
			}
		}

		key := strings.ToUpper(cell(keyIdx))
		if len([]rune(key)) > 32 {
			key = string([]rune(key)[:32])
		}

		out = append(out, jiraImportRow{
			Title:           title,
			Description:     cell(descIdx),
			IssueType:       normalizeJiraIssueType(cell(typeIdx)),
			Status:          normalizeJiraStatus(cell(statIdx)),
			Priority:        normalizeJiraPriority(cell(prioIdx)),
			StoryPoints:     pts,
			ExternalJiraKey: key,
			Tags:            tags,
		})
		if len(out) >= 200 {
			break
		}
	}
	if len(out) == 0 {
		return nil, errors.New("no valid issue rows found in CSV")
	}
	return out, nil
}

// ImportJiraCSV imports Atlassian Jira CSV issue exports into OpenWork Tasks/Sprints cleanly.
func (e *Env) ImportJiraCSV(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageJira); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		CSVText  string  `json:"csv_text"`
		SprintID *string `json:"sprint_id"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	normalizeOptionalUUIDs(&body.SprintID)

	parsedRows, err := parseJiraCSV(body.CSVText)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	if err := verifyOptionalTaskRefs(c.Context(), tx, groupID, "", body.SprintID, nil); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	created := make([]TaskDTO, 0, len(parsedRows))
	for _, row := range parsedRows {
		code, err := nextGroupTaskCode(c.Context(), tx, groupID)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "work group not found"})
		}
		tagsJSON, _ := json.Marshal(row.Tags)
		if row.Tags == nil {
			tagsJSON = []byte("[]")
		}
		var newID string
		if err := tx.QueryRow(c.Context(), `
			INSERT INTO tasks (
				work_group_id, code, title, description, issue_type, status, priority,
				story_points, sprint_id, reporter_id, external_jira_key, tags, created_by
			)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $10)
			RETURNING id
		`, groupID, code, row.Title, row.Description, row.IssueType, row.Status, row.Priority,
			row.StoryPoints, body.SprintID, uid, row.ExternalJiraKey, tagsJSON).Scan(&newID); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed inserting imported issue"})
		}
		if t, err := fetchTaskDTOByID(c.Context(), tx, newID); err == nil {
			created = append(created, t)
		}
	}

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID: uid, WorkGroupID: groupID, Action: "tasks.jira_csv_imported", TargetType: "work_group", TargetID: groupID,
		Metadata: map[string]any{"imported_count": len(created)}, IPAddress: c.IP(),
	})

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"imported_count": len(created), "tasks": created})
}
