package handlers

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

type jiraConnectionRow struct {
	WorkGroupID   string
	SiteURL       string
	AccountEmail  string
	APITokenEnc   []byte
	ProjectKey    string
	JQLFilter     string
	AutoPush      bool
	WebhookSecret string
	LastSyncedAt  *time.Time
}

func validateJiraSiteURL(raw string) (string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return "", errors.New("site_url is required (e.g. https://company.atlassian.net)")
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.Host == "" {
		return "", errors.New("invalid site_url")
	}
	host := strings.ToLower(u.Hostname())
	isLocal := host == "localhost" || host == "127.0.0.1"
	if u.Scheme != "https" && !(isLocal && u.Scheme == "http") {
		return "", errors.New("site_url must use https://")
	}
	return u.Scheme + "://" + u.Host + strings.TrimRight(u.Path, "/"), nil
}

func randomWebhookSecret() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func jiraBasicAuthHeader(email, token string) string {
	creds := base64.StdEncoding.EncodeToString([]byte(email + ":" + token))
	return "Basic " + creds
}

func jiraDoRequest(ctx context.Context, method, fullURL, email, token string, body any) (int, []byte, error) {
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return 0, nil, err
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, fullURL, reader)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", jiraBasicAuthHeader(email, token))
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	return resp.StatusCode, raw, nil
}

func jiraADFToPlainText(raw json.RawMessage) string {
	if len(raw) == 0 || string(raw) == "null" {
		return ""
	}
	var asStr string
	if json.Unmarshal(raw, &asStr) == nil {
		return strings.TrimSpace(asStr)
	}
	var node struct {
		Type    string            `json:"type"`
		Text    string            `json:"text"`
		Content []json.RawMessage `json:"content"`
	}
	if json.Unmarshal(raw, &node) != nil {
		return ""
	}
	if node.Type == "text" {
		return node.Text
	}
	if node.Type == "hardBreak" {
		return "\n"
	}
	var parts []string
	for _, child := range node.Content {
		if t := jiraADFToPlainText(child); t != "" {
			parts = append(parts, t)
		}
	}
	if node.Type == "paragraph" || node.Type == "heading" || node.Type == "listItem" {
		return strings.Join(parts, "") + "\n"
	}
	return strings.TrimSpace(strings.Join(parts, ""))
}

func plainTextToJiraADF(text string) map[string]any {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		trimmed = "Created from OpenWork"
	}
	lines := strings.Split(trimmed, "\n")
	blocks := make([]map[string]any, 0, len(lines))
	for _, line := range lines {
		content := []map[string]any{}
		if line != "" {
			content = append(content, map[string]any{"type": "text", "text": line})
		}
		blocks = append(blocks, map[string]any{"type": "paragraph", "content": content})
	}
	return map[string]any{
		"type":    "doc",
		"version": 1,
		"content": blocks,
	}
}

func mapOpenWorkTypeToJira(issueType string) string {
	switch issueType {
	case "epic":
		return "Epic"
	case "story":
		return "Story"
	case "bug":
		return "Bug"
	case "subtask":
		return "Sub-task"
	default:
		return "Task"
	}
}

func mapOpenWorkPriorityToJira(prio string) string {
	switch prio {
	case "urgent":
		return "Highest"
	case "high":
		return "High"
	case "low":
		return "Low"
	default:
		return "Medium"
	}
}

func (e *Env) loadJiraConnection(ctx context.Context, groupID string) (*jiraConnectionRow, string, error) {
	var row jiraConnectionRow
	err := e.Pool.QueryRow(ctx, `
		SELECT work_group_id, site_url, account_email, api_token_enc, project_key, jql_filter, auto_push, webhook_secret, last_synced_at
		FROM jira_connections
		WHERE work_group_id = $1
	`, groupID).Scan(
		&row.WorkGroupID, &row.SiteURL, &row.AccountEmail, &row.APITokenEnc, &row.ProjectKey,
		&row.JQLFilter, &row.AutoPush, &row.WebhookSecret, &row.LastSyncedAt,
	)
	if err != nil {
		return nil, "", err
	}
	plain, err := security.DecryptAESGCM(e.Config.EncryptionKey, row.APITokenEnc)
	if err != nil {
		return nil, "", errors.New("could not decrypt Jira API token")
	}
	return &row, string(plain), nil
}

func (e *Env) verifyJiraAuth(ctx context.Context, siteURL, email, token, projectKey string) (accountName string, projectName string, err error) {
	status, raw, err := jiraDoRequest(ctx, http.MethodGet, siteURL+"/rest/api/3/myself", email, token, nil)
	if err != nil {
		return "", "", fmt.Errorf("failed contacting Jira: %w", err)
	}
	if status < 200 || status >= 300 {
		return "", "", fmt.Errorf("Jira authentication failed (HTTP %d)", status)
	}
	var me struct {
		DisplayName string `json:"displayName"`
	}
	_ = json.Unmarshal(raw, &me)
	accountName = me.DisplayName

	if projectKey != "" {
		pStatus, pRaw, err := jiraDoRequest(ctx, http.MethodGet, siteURL+"/rest/api/3/project/"+url.PathEscape(projectKey), email, token, nil)
		if err != nil {
			return accountName, "", fmt.Errorf("failed reading Jira project %s: %w", projectKey, err)
		}
		if pStatus < 200 || pStatus >= 300 {
			return accountName, "", fmt.Errorf("Jira project %s not found or inaccessible (HTTP %d)", projectKey, pStatus)
		}
		var pr struct {
			Name string `json:"name"`
		}
		_ = json.Unmarshal(pRaw, &pr)
		projectName = pr.Name
	}
	return accountName, projectName, nil
}

// GetJiraConnection returns the Work Group's Jira Cloud sync status without exposing secrets.
func (e *Env) GetJiraConnection(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewTasks); err != nil {
		return handleRBACErr(c, err)
	}

	var row jiraConnectionRow
	err := e.Pool.QueryRow(c.Context(), `
		SELECT work_group_id, site_url, account_email, project_key, jql_filter, auto_push, webhook_secret, last_synced_at
		FROM jira_connections
		WHERE work_group_id = $1
	`, groupID).Scan(
		&row.WorkGroupID, &row.SiteURL, &row.AccountEmail, &row.ProjectKey,
		&row.JQLFilter, &row.AutoPush, &row.WebhookSecret, &row.LastSyncedAt,
	)
	if err != nil {
		return c.JSON(fiber.Map{
			"connected": false,
		})
	}
	webhookURL := fmt.Sprintf("%s/api/v1/webhooks/jira/%s?secret=%s",
		strings.TrimRight(e.Config.BackendPublicURL, "/"), groupID, row.WebhookSecret)
	return c.JSON(fiber.Map{
		"connected":      true,
		"site_url":       row.SiteURL,
		"account_email":  row.AccountEmail,
		"project_key":    row.ProjectKey,
		"jql_filter":     row.JQLFilter,
		"auto_push":      row.AutoPush,
		"webhook_url":    webhookURL,
		"last_synced_at": row.LastSyncedAt,
		"has_token":      true,
	})
}

// UpsertJiraConnection validates, AES-encrypts, and persists Atlassian Jira Cloud API credentials for a Work Group.
func (e *Env) UpsertJiraConnection(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageTasks); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		SiteURL      string `json:"site_url"`
		AccountEmail string `json:"account_email"`
		APIToken     string `json:"api_token"`
		ProjectKey   string `json:"project_key"`
		JQLFilter    string `json:"jql_filter"`
		AutoPush     bool   `json:"auto_push"`
		SkipVerify   bool   `json:"skip_verify"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	siteURL, err := validateJiraSiteURL(body.SiteURL)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	email := strings.TrimSpace(body.AccountEmail)
	if email == "" || !strings.Contains(email, "@") {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "valid Atlassian account_email is required"})
	}
	proj := strings.ToUpper(strings.TrimSpace(body.ProjectKey))
	if proj == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "project_key is required (e.g. PROJ)"})
	}

	token := strings.TrimSpace(body.APIToken)
	var secret string
	if existing, existingToken, err := e.loadJiraConnection(c.Context(), groupID); err == nil {
		if token == "" {
			token = existingToken
		}
		secret = existing.WebhookSecret
	}
	if token == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "api_token is required for new Jira connection"})
	}
	if secret == "" {
		secret = randomWebhookSecret()
	}

	var accountName, projectName string
	if !body.SkipVerify {
		accountName, projectName, err = e.verifyJiraAuth(c.Context(), siteURL, email, token, proj)
		if err != nil {
			return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
		}
	}

	tokenEnc, err := security.EncryptAESGCM(e.Config.EncryptionKey, []byte(token))
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed encrypting Jira token"})
	}

	_, err = e.Pool.Exec(c.Context(), `
		INSERT INTO jira_connections (work_group_id, site_url, account_email, api_token_enc, project_key, jql_filter, auto_push, webhook_secret, updated_by, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
		ON CONFLICT (work_group_id) DO UPDATE
		SET site_url      = EXCLUDED.site_url,
		    account_email = EXCLUDED.account_email,
		    api_token_enc = EXCLUDED.api_token_enc,
		    project_key   = EXCLUDED.project_key,
		    jql_filter    = EXCLUDED.jql_filter,
		    auto_push     = EXCLUDED.auto_push,
		    updated_by    = EXCLUDED.updated_by,
		    updated_at    = NOW()
	`, groupID, siteURL, email, tokenEnc, proj, strings.TrimSpace(body.JQLFilter), body.AutoPush, secret, uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed saving Jira connection"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID: uid, WorkGroupID: groupID, Action: "jira.connected", TargetType: "work_group", TargetID: groupID,
		Metadata: map[string]any{"site_url": siteURL, "project_key": proj}, IPAddress: c.IP(),
	})

	webhookURL := fmt.Sprintf("%s/api/v1/webhooks/jira/%s?secret=%s",
		strings.TrimRight(e.Config.BackendPublicURL, "/"), groupID, secret)
	return c.JSON(fiber.Map{
		"connected":    true,
		"site_url":     siteURL,
		"project_key":  proj,
		"account_name": accountName,
		"project_name": projectName,
		"webhook_url":  webhookURL,
	})
}

func (e *Env) DeleteJiraConnection(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageTasks); err != nil {
		return handleRBACErr(c, err)
	}
	_, _ = e.Pool.Exec(c.Context(), `DELETE FROM jira_connections WHERE work_group_id = $1`, groupID)
	return c.JSON(fiber.Map{"disconnected": true})
}

func (e *Env) TestJiraConnection(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageTasks); err != nil {
		return handleRBACErr(c, err)
	}
	conn, token, err := e.loadJiraConnection(c.Context(), groupID)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Jira is not connected for this work group"})
	}
	acc, projName, err := e.verifyJiraAuth(c.Context(), conn.SiteURL, conn.AccountEmail, token, conn.ProjectKey)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(fiber.Map{"ok": true, "account_name": acc, "project_name": projName})
}

type jiraAPIIssue struct {
	Key    string `json:"key"`
	Fields struct {
		Summary     string          `json:"summary"`
		Description json.RawMessage `json:"description"`
		Labels      []string        `json:"labels"`
		IssueType   *struct {
			Name string `json:"name"`
		} `json:"issuetype"`
		Status *struct {
			Name           string `json:"name"`
			StatusCategory *struct {
				Key string `json:"key"`
			} `json:"statusCategory"`
		} `json:"status"`
		Priority *struct {
			Name string `json:"name"`
		} `json:"priority"`
		StoryPointsA *float64 `json:"customfield_10016"`
		StoryPointsB *float64 `json:"customfield_10026"`
	} `json:"fields"`
}

func (e *Env) upsertJiraIssueIntoGroup(ctx context.Context, groupID, actorUID string, conn *jiraConnectionRow, iss jiraAPIIssue, sprintID *string) (task TaskDTO, created bool, err error) {
	extKey := strings.ToUpper(strings.TrimSpace(iss.Key))
	if extKey == "" || strings.TrimSpace(iss.Fields.Summary) == "" {
		return task, false, errors.New("missing jira issue key or summary")
	}

	issueType := "task"
	if iss.Fields.IssueType != nil {
		issueType = normalizeJiraIssueType(iss.Fields.IssueType.Name)
	}
	status := "todo"
	if iss.Fields.Status != nil {
		status = normalizeJiraStatus(iss.Fields.Status.Name)
		if iss.Fields.Status.StatusCategory != nil {
			switch iss.Fields.Status.StatusCategory.Key {
			case "done":
				status = "done"
			case "indeterminate":
				if status == "todo" || status == "backlog" {
					status = "in_progress"
				}
			}
		}
	}
	priority := "medium"
	if iss.Fields.Priority != nil {
		priority = normalizeJiraPriority(iss.Fields.Priority.Name)
	}
	var pts *int
	for _, rawPt := range []*float64{iss.Fields.StoryPointsA, iss.Fields.StoryPointsB} {
		if rawPt != nil && *rawPt >= 0 && *rawPt <= 100 {
			n := int(*rawPt)
			pts = &n
			break
		}
	}
	desc := jiraADFToPlainText(iss.Fields.Description)
	extURL := conn.SiteURL + "/browse/" + url.PathEscape(extKey)
	tagsJSON, _ := json.Marshal(iss.Fields.Labels)
	if iss.Fields.Labels == nil {
		tagsJSON = []byte("[]")
	}

	tx, err := e.Pool.Begin(ctx)
	if err != nil {
		return task, false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var existingID string
	findErr := tx.QueryRow(ctx, `
		SELECT id FROM tasks WHERE work_group_id = $1 AND UPPER(external_jira_key) = $2 AND deleted_at IS NULL
		LIMIT 1
	`, groupID, extKey).Scan(&existingID)

	if findErr == nil && existingID != "" {
		_, err = tx.Exec(ctx, `
			UPDATE tasks
			SET title = $2, description = CASE WHEN $3 <> '' THEN $3 ELSE description END,
			    issue_type = $4, status = $5, priority = $6,
			    story_points = COALESCE($7, story_points),
			    external_jira_url = $8,
			    tags = $9::jsonb,
			    updated_at = NOW()
			WHERE id = $1
		`, existingID, strings.TrimSpace(iss.Fields.Summary), desc, issueType, status, priority, pts, extURL, tagsJSON)
		if err != nil {
			return task, false, err
		}
		t, err := fetchTaskDTOByID(ctx, tx, existingID)
		if err != nil {
			return task, false, err
		}
		if err := tx.Commit(ctx); err != nil {
			return task, false, err
		}
		return t, false, nil
	}

	code, err := nextGroupTaskCode(ctx, tx, groupID)
	if err != nil {
		return task, false, err
	}
	var newID string
	var actorPtr *string
	if actorUID != "" {
		actorPtr = &actorUID
	}
	if err := tx.QueryRow(ctx, `
		INSERT INTO tasks (
			work_group_id, code, title, description, issue_type, status, priority,
			story_points, sprint_id, reporter_id, external_jira_key, external_jira_url, tags, created_by
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $10)
		RETURNING id
	`, groupID, code, strings.TrimSpace(iss.Fields.Summary), desc, issueType, status, priority,
		pts, sprintID, actorPtr, extKey, extURL, tagsJSON).Scan(&newID); err != nil {
		return task, false, err
	}
	t, err := fetchTaskDTOByID(ctx, tx, newID)
	if err != nil {
		return task, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return task, false, err
	}
	return t, true, nil
}

// PullJiraIssues fetches live issues from the configured Atlassian Jira project and upserts them into OpenWork.
func (e *Env) PullJiraIssues(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageTasks); err != nil {
		return handleRBACErr(c, err)
	}

	conn, token, err := e.loadJiraConnection(c.Context(), groupID)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "connect Jira first"})
	}

	var body struct {
		JQL        string  `json:"jql"`
		SprintID   *string `json:"sprint_id"`
		MaxResults int     `json:"max_results"`
	}
	_ = c.BodyParser(&body)
	normalizeOptionalUUIDs(&body.SprintID)

	if body.SprintID != nil && *body.SprintID != "" {
		var ok bool
		if err := e.Pool.QueryRow(c.Context(), `SELECT EXISTS(SELECT 1 FROM sprints WHERE id = $1 AND work_group_id = $2)`, *body.SprintID, groupID).Scan(&ok); err != nil || !ok {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "target sprint not found"})
		}
	}

	jql := strings.TrimSpace(body.JQL)
	if jql == "" {
		jql = strings.TrimSpace(conn.JQLFilter)
	}
	if jql == "" {
		jql = fmt.Sprintf("project = %s ORDER BY updated DESC", conn.ProjectKey)
	}
	limit := body.MaxResults
	if limit <= 0 || limit > 100 {
		limit = 50
	}

	fields := []string{"summary", "description", "issuetype", "status", "priority", "labels", "customfield_10016", "customfield_10026"}
	status, raw, err := jiraDoRequest(c.Context(), http.MethodPost, conn.SiteURL+"/rest/api/3/search/jql", conn.AccountEmail, token, map[string]any{
		"jql":        jql,
		"maxResults": limit,
		"fields":     fields,
	})
	if err == nil && (status == http.StatusNotFound || status == http.StatusMethodNotAllowed) {
		// Fallback for older Jira Cloud/Server endpoints
		q := url.Values{}
		q.Set("jql", jql)
		q.Set("maxResults", fmt.Sprintf("%d", limit))
		q.Set("fields", strings.Join(fields, ","))
		status, raw, err = jiraDoRequest(c.Context(), http.MethodGet, conn.SiteURL+"/rest/api/3/search?"+q.Encode(), conn.AccountEmail, token, nil)
	}
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": fmt.Sprintf("Jira pull failed: %v", err)})
	}
	if status < 200 || status >= 300 {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": fmt.Sprintf("Jira search returned HTTP %d", status)})
	}

	var parsed struct {
		Issues []jiraAPIIssue `json:"issues"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": "could not parse Jira search response"})
	}

	createdCount := 0
	updatedCount := 0
	syncedTasks := make([]TaskDTO, 0, len(parsed.Issues))
	for _, iss := range parsed.Issues {
		t, wasCreated, err := e.upsertJiraIssueIntoGroup(c.Context(), groupID, uid, conn, iss, body.SprintID)
		if err != nil {
			continue
		}
		if wasCreated {
			createdCount++
		} else {
			updatedCount++
		}
		syncedTasks = append(syncedTasks, t)
	}

	_, _ = e.Pool.Exec(c.Context(), `UPDATE jira_connections SET last_synced_at = NOW(), updated_at = NOW() WHERE work_group_id = $1`, groupID)
	return c.JSON(fiber.Map{
		"created_count": createdCount,
		"updated_count": updatedCount,
		"tasks":         syncedTasks,
	})
}

func (e *Env) syncTaskToJira(ctx context.Context, conn *jiraConnectionRow, token string, task *TaskDTO) (string, string, error) {
	if task.ExternalJiraKey == "" {
		payload := map[string]any{
			"fields": map[string]any{
				"project":     map[string]string{"key": conn.ProjectKey},
				"summary":     task.Title,
				"description": plainTextToJiraADF(task.Description),
				"issuetype":   map[string]string{"name": mapOpenWorkTypeToJira(task.IssueType)},
				"priority":    map[string]string{"name": mapOpenWorkPriorityToJira(task.Priority)},
			},
		}
		status, raw, err := jiraDoRequest(ctx, http.MethodPost, conn.SiteURL+"/rest/api/3/issue", conn.AccountEmail, token, payload)
		if err != nil || status < 200 || status >= 300 {
			return "", "", fmt.Errorf("failed creating issue in Jira (HTTP %d)", status)
		}
		var created struct {
			Key string `json:"key"`
		}
		if err := json.Unmarshal(raw, &created); err != nil || created.Key == "" {
			return "", "", errors.New("Jira did not return created issue key")
		}
		extURL := conn.SiteURL + "/browse/" + url.PathEscape(created.Key)
		_ = e.transitionJiraIssueIfNeeded(ctx, conn, token, created.Key, task.Status)
		return strings.ToUpper(created.Key), extURL, nil
	}

	payload := map[string]any{
		"fields": map[string]any{
			"summary":     task.Title,
			"description": plainTextToJiraADF(task.Description),
			"priority":    map[string]string{"name": mapOpenWorkPriorityToJira(task.Priority)},
		},
	}
	status, _, err := jiraDoRequest(ctx, http.MethodPut, conn.SiteURL+"/rest/api/3/issue/"+url.PathEscape(task.ExternalJiraKey), conn.AccountEmail, token, payload)
	if err != nil || status < 200 || status >= 300 {
		return "", "", fmt.Errorf("failed updating Jira issue %s (HTTP %d)", task.ExternalJiraKey, status)
	}
	_ = e.transitionJiraIssueIfNeeded(ctx, conn, token, task.ExternalJiraKey, task.Status)
	return task.ExternalJiraKey, conn.SiteURL + "/browse/" + url.PathEscape(task.ExternalJiraKey), nil
}

func (e *Env) transitionJiraIssueIfNeeded(ctx context.Context, conn *jiraConnectionRow, token, jiraKey, targetStatus string) error {
	status, raw, err := jiraDoRequest(ctx, http.MethodGet, conn.SiteURL+"/rest/api/3/issue/"+url.PathEscape(jiraKey)+"/transitions", conn.AccountEmail, token, nil)
	if err != nil || status < 200 || status >= 300 {
		return err
	}
	var tr struct {
		Transitions []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
			To   struct {
				Name string `json:"name"`
			} `json:"to"`
		} `json:"transitions"`
	}
	if json.Unmarshal(raw, &tr) != nil {
		return nil
	}
	for _, candidate := range tr.Transitions {
		if normalizeJiraStatus(candidate.To.Name) == targetStatus || normalizeJiraStatus(candidate.Name) == targetStatus {
			_, _, _ = jiraDoRequest(ctx, http.MethodPost, conn.SiteURL+"/rest/api/3/issue/"+url.PathEscape(jiraKey)+"/transitions", conn.AccountEmail, token, map[string]any{
				"transition": map[string]string{"id": candidate.ID},
			})
			break
		}
	}
	return nil
}

// PushTaskToJira creates or updates a linked Jira issue directly from an OpenWork task.
func (e *Env) PushTaskToJira(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	taskID := c.Params("taskId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageTasks); err != nil {
		return handleRBACErr(c, err)
	}

	conn, token, err := e.loadJiraConnection(c.Context(), groupID)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "connect Jira first"})
	}
	t, err := fetchTaskDTOByID(c.Context(), e.Pool, taskID)
	if err != nil || t.WorkGroupID != groupID {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "issue not found"})
	}

	extKey, extURL, err := e.syncTaskToJira(c.Context(), conn, token, &t)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}

	_, _ = e.Pool.Exec(c.Context(), `
		UPDATE tasks SET external_jira_key = $2, external_jira_url = $3, updated_at = NOW() WHERE id = $1
	`, taskID, extKey, extURL)
	updated, _ := fetchTaskDTOByID(c.Context(), e.Pool, taskID)
	return c.JSON(fiber.Map{"task": updated, "external_jira_key": extKey, "external_jira_url": extURL})
}

func (e *Env) tryAutoPushTask(groupID string, task TaskDTO) {
	if task.ExternalJiraKey == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	conn, token, err := e.loadJiraConnection(ctx, groupID)
	if err != nil || !conn.AutoPush {
		return
	}
	_, _, _ = e.syncTaskToJira(ctx, conn, token, &task)
}

// HandleJiraWebhook receives Jira Cloud webhook events (jira:issue_created / jira:issue_updated) and updates OpenWork.
func (e *Env) HandleJiraWebhook(c *fiber.Ctx) error {
	groupID := c.Params("groupId")
	conn, _, err := e.loadJiraConnection(c.Context(), groupID)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "unknown Jira integration"})
	}
	providedSecret := strings.TrimSpace(c.Get("X-OpenWork-Jira-Secret"))
	if providedSecret == "" {
		providedSecret = strings.TrimSpace(c.Query("secret"))
	}
	if subtle.ConstantTimeCompare([]byte(providedSecret), []byte(conn.WebhookSecret)) != 1 {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid webhook secret"})
	}

	var payload struct {
		WebhookEvent string       `json:"webhookEvent"`
		Issue        jiraAPIIssue `json:"issue"`
	}
	if err := c.BodyParser(&payload); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid webhook payload"})
	}
	t, created, err := e.upsertJiraIssueIntoGroup(c.Context(), groupID, "", conn, payload.Issue, nil)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(fiber.Map{"ok": true, "created": created, "task": t})
}
