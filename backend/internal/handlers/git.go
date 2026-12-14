package handlers

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/gitclient"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

var (
	repoNameRe = regexp.MustCompile(`^[a-zA-Z0-9._-]{2,64}$`)
	taskCodeRe = regexp.MustCompile(`(?i)#?([A-Z]{2,5}-\d+)`)
)

// RepoDTO represents a Git repository managed inside a Work Group.
type RepoDTO struct {
	ID                string    `json:"id"`
	WorkGroupID       string    `json:"work_group_id"`
	Name              string    `json:"name"`
	OwnerName         string    `json:"owner_name"`
	Description       string    `json:"description"`
	DefaultBranch     string    `json:"default_branch"`
	IsPrivate         bool      `json:"is_private"`
	ProtectedBranches []string  `json:"protected_branches"`
	FeedChannelID     *string   `json:"feed_channel_id"`
	CloneHTTPURL      string    `json:"clone_http_url"`
	MyPermission      string    `json:"my_permission"`
	CreatedAt         time.Time `json:"created_at"`
}

// RepoAccessDTO represents a user's effective or explicit access on a repo.
type RepoAccessDTO struct {
	UserID       string     `json:"user_id"`
	Username     string     `json:"username"`
	DisplayName  string     `json:"display_name"`
	RoleName     string     `json:"role_name"`
	Permission   string     `json:"permission"` // "read", "write", "maintain"
	Source       string     `json:"source"`     // "explicit" or "role"
	SyncedAt     *time.Time `json:"synced_at"`
}

// CodeRemarkDTO represents an inline line-by-line code review comment.
type CodeRemarkDTO struct {
	ID             string    `json:"id"`
	RepoID         string    `json:"repo_id"`
	AuthorID       *string   `json:"author_id"`
	AuthorUsername string    `json:"author_username"`
	RefType        string    `json:"ref_type"`
	RefID          string    `json:"ref_id"`
	FilePath       string    `json:"file_path"`
	LineNumber     int       `json:"line_number"`
	Body           string    `json:"body"`
	Resolved       bool      `json:"resolved"`
	CreatedAt      time.Time `json:"created_at"`
}

// PushEventDTO represents an immutable Git push/PR/merge audit record.
type PushEventDTO struct {
	ID            string          `json:"id"`
	RepoID        string          `json:"repo_id"`
	RepoName      string          `json:"repo_name"`
	WorkGroupID   string          `json:"work_group_id"`
	ActorUsername string          `json:"actor_username"`
	EventType     string          `json:"event_type"`
	Branch        string          `json:"branch"`
	BeforeSHA     string          `json:"before_sha"`
	AfterSHA      string          `json:"after_sha"`
	CommitCount   int             `json:"commit_count"`
	Commits       json.RawMessage `json:"commits"`
	PRNumber      *int            `json:"pr_number"`
	PRTitle       string          `json:"pr_title"`
	CreatedAt     time.Time       `json:"created_at"`
}

// TaskGitLinkDTO connects commits/PRs to Task cards.
type TaskGitLinkDTO struct {
	ID             string    `json:"id"`
	TaskID         string    `json:"task_id"`
	RepoID         string    `json:"repo_id"`
	RepoName       string    `json:"repo_name"`
	CommitSHA      string    `json:"commit_sha"`
	CommitMessage  string    `json:"commit_message"`
	PRNumber       *int      `json:"pr_number"`
	AuthorUsername string    `json:"author_username"`
	CreatedAt      time.Time `json:"created_at"`
}

// ResolveEffectiveGitPermission computes highest Git access ("maintain" > "write" > "read" > "").
func ResolveEffectiveGitPermission(rolePerms int64, explicitPerm string, isOrgOwner bool) string {
	if isOrgOwner || rbac.Has(rolePerms, rbac.PermGitMaintain, isOrgOwner) {
		return "maintain"
	}
	rank := func(p string) int {
		switch p {
		case "maintain":
			return 3
		case "write":
			return 2
		case "read":
			return 1
		default:
			return 0
		}
	}
	rolePerm := ""
	if rbac.Has(rolePerms, rbac.PermGitWrite, false) {
		rolePerm = "write"
	} else if rbac.Has(rolePerms, rbac.PermGitRead, false) {
		rolePerm = "read"
	}
	if rank(explicitPerm) > rank(rolePerm) {
		return explicitPerm
	}
	return rolePerm
}

// VerifyGiteaSignature checks the HMAC-SHA256 X-Gitea-Signature header in constant time.
func VerifyGiteaSignature(secret, signatureHex string, body []byte) bool {
	if secret == "" || signatureHex == "" {
		return false
	}
	sigHex := strings.TrimPrefix(strings.TrimSpace(signatureHex), "sha256=")
	sigBytes, err := hex.DecodeString(sigHex)
	if err != nil {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	expected := mac.Sum(nil)
	return hmac.Equal(sigBytes, expected)
}

// ExtractTaskCodes finds unique uppercase task codes (e.g., ENG-12) mentioned in commit/PR text.
func ExtractTaskCodes(text string) []string {
	matches := taskCodeRe.FindAllStringSubmatch(text, -1)
	seen := make(map[string]bool)
	out := []string{}
	for _, m := range matches {
		code := strings.ToUpper(m[1])
		if !seen[code] {
			seen[code] = true
			out = append(out, code)
		}
	}
	return out
}

func (e *Env) ensureUserGiteaAccount(ctx context.Context, userID string) (string, error) {
	var giteaUname string
	err := e.Pool.QueryRow(ctx, `SELECT gitea_username FROM git_accounts WHERE user_id = $1`, userID).Scan(&giteaUname)
	if err == nil && giteaUname != "" {
		return giteaUname, nil
	}

	var uname, email, dname string
	if err := e.Pool.QueryRow(ctx, `SELECT username, email, display_name FROM users WHERE id = $1`, userID).Scan(&uname, &email, &dname); err != nil {
		return "", err
	}
	giteaUname = strings.ToLower(uname)

	var giteaID int64
	if e.Git != nil && e.Git.Configured() {
		randPw, _, _ := security.GenerateToken(18)
		id, gerr := e.Git.EnsureUser(ctx, giteaUname, email, dname, randPw+"A1!")
		if gerr != nil {
			return "", gerr
		}
		giteaID = id
	}

	_, err = e.Pool.Exec(ctx, `
		INSERT INTO git_accounts (user_id, gitea_username, gitea_user_id)
		VALUES ($1, $2, $3)
		ON CONFLICT (user_id) DO UPDATE SET gitea_user_id = EXCLUDED.gitea_user_id, updated_at = NOW()
	`, userID, giteaUname, giteaID)
	return giteaUname, err
}

// SyncUserReposForGroup automatically syncs a user's Git permissions across all repos in a Work Group.
func (e *Env) SyncUserReposForGroup(ctx context.Context, groupID, userID string) {
	var rolePerms int64
	var isOwner bool
	_ = e.Pool.QueryRow(ctx, `SELECT is_org_owner FROM users WHERE id = $1`, userID).Scan(&isOwner)
	_ = e.Pool.QueryRow(ctx, `
		SELECT COALESCE(r.permissions, 0)
		FROM group_memberships gm
		JOIN roles r ON r.id = gm.role_id
		WHERE gm.work_group_id = $1 AND gm.user_id = $2
	`, groupID, userID).Scan(&rolePerms)

	rows, err := e.Pool.Query(ctx, `
		SELECT gr.id, gr.owner_name, gr.name, COALESCE(gra.permission, '')
		FROM git_repos gr
		LEFT JOIN git_repo_access gra ON gra.repo_id = gr.id AND gra.user_id = $2
		WHERE gr.work_group_id = $1
	`, groupID, userID)
	if err != nil {
		return
	}
	type repoRow struct {
		ID, Owner, Name, Explicit string
	}
	var list []repoRow
	for rows.Next() {
		var rr repoRow
		if rows.Scan(&rr.ID, &rr.Owner, &rr.Name, &rr.Explicit) == nil {
			list = append(list, rr)
		}
	}
	rows.Close()

	if len(list) == 0 {
		return
	}
	giteaUname, err := e.ensureUserGiteaAccount(ctx, userID)
	if err != nil {
		return
	}

	for _, rr := range list {
		eff := ResolveEffectiveGitPermission(rolePerms, rr.Explicit, isOwner)
		if e.Git != nil && e.Git.Configured() {
			if eff == "" {
				_ = e.Git.RemoveCollaborator(ctx, rr.Owner, rr.Name, giteaUname)
			} else {
				_ = e.Git.SyncCollaborator(ctx, rr.Owner, rr.Name, giteaUname, eff)
			}
		}
		if rr.Explicit != "" {
			_, _ = e.Pool.Exec(ctx, `UPDATE git_repo_access SET synced_at = NOW() WHERE repo_id = $1 AND user_id = $2`, rr.ID, userID)
		}
	}
}

func (e *Env) syncAllGroupRepoAccess(ctx context.Context, groupID string) {
	rows, err := e.Pool.Query(ctx, `
		SELECT DISTINCT user_id::text FROM (
			SELECT user_id FROM group_memberships WHERE work_group_id = $1
			UNION
			SELECT gra.user_id FROM git_repo_access gra JOIN git_repos gr ON gr.id = gra.repo_id WHERE gr.work_group_id = $1
		) u
	`, groupID)
	if err != nil {
		return
	}
	var uids []string
	for rows.Next() {
		var u string
		if rows.Scan(&u) == nil {
			uids = append(uids, u)
		}
	}
	rows.Close()
	for _, uid := range uids {
		e.SyncUserReposForGroup(ctx, groupID, uid)
	}
}

func (e *Env) resolveRepoAccess(ctx context.Context, groupID, repoID, userID string, isOrgOwner bool) (*RepoDTO, string, error) {
	var r RepoDTO
	var protRaw []byte
	err := e.Pool.QueryRow(ctx, `
		SELECT id, work_group_id, name, owner_name, description, default_branch, is_private, protected_branches, feed_channel_id, created_at
		FROM git_repos WHERE id = $1 AND work_group_id = $2
	`, repoID, groupID).Scan(
		&r.ID, &r.WorkGroupID, &r.Name, &r.OwnerName, &r.Description, &r.DefaultBranch, &r.IsPrivate, &protRaw, &r.FeedChannelID, &r.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, "", errors.New("repository not found")
	}
	if err != nil {
		return nil, "", err
	}
	_ = json.Unmarshal(protRaw, &r.ProtectedBranches)
	r.CloneHTTPURL = fmt.Sprintf("%s/%s/%s.git", e.Config.GiteaPublicURL, r.OwnerName, r.Name)

	access, err := rbac.ResolveGroupAccess(ctx, e.Pool, groupID, userID, isOrgOwner)
	if err != nil {
		return nil, "", err
	}
	var explicit string
	_ = e.Pool.QueryRow(ctx, `SELECT permission FROM git_repo_access WHERE repo_id = $1 AND user_id = $2`, repoID, userID).Scan(&explicit)

	eff := ResolveEffectiveGitPermission(access.Permissions, explicit, isOrgOwner)
	if eff == "" {
		return nil, "", rbac.ErrForbidden
	}
	r.MyPermission = eff
	return &r, eff, nil
}

// ListRepos returns repositories accessible to the user inside a Work Group.
func (e *Env) ListRepos(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT gr.id, gr.work_group_id, gr.name, gr.owner_name, gr.description, gr.default_branch,
		       gr.is_private, gr.protected_branches, gr.feed_channel_id, gr.created_at,
		       COALESCE(gra.permission, '')
		FROM git_repos gr
		LEFT JOIN git_repo_access gra ON gra.repo_id = gr.id AND gra.user_id = $2
		WHERE gr.work_group_id = $1
		ORDER BY gr.created_at DESC
	`, groupID, uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list repos"})
	}
	defer rows.Close()

	repos := []RepoDTO{}
	for rows.Next() {
		var r RepoDTO
		var protRaw []byte
		var explicit string
		if err := rows.Scan(
			&r.ID, &r.WorkGroupID, &r.Name, &r.OwnerName, &r.Description, &r.DefaultBranch,
			&r.IsPrivate, &protRaw, &r.FeedChannelID, &r.CreatedAt, &explicit,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		eff := ResolveEffectiveGitPermission(access.Permissions, explicit, isOwner)
		if eff == "" {
			continue
		}
		_ = json.Unmarshal(protRaw, &r.ProtectedBranches)
		r.CloneHTTPURL = fmt.Sprintf("%s/%s/%s.git", e.Config.GiteaPublicURL, r.OwnerName, r.Name)
		r.MyPermission = eff
		repos = append(repos, r)
	}

	return c.JSON(fiber.Map{
		"repos":            repos,
		"gitea_configured": e.Git != nil && e.Git.Configured(),
	})
}

// CreateRepo initializes a new repository in Gitea, registers a signed webhook, auto-syncs role permissions, and links a feed channel.
func (e *Env) CreateRepo(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermGitMaintain); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Name          string  `json:"name"`
		Description   string  `json:"description"`
		DefaultBranch string  `json:"default_branch"`
		IsPrivate     *bool   `json:"is_private"`
		FeedChannelID *string `json:"feed_channel_id"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	name := strings.TrimSpace(body.Name)
	if !repoNameRe.MatchString(name) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "repo name must be 2-64 chars (letters, numbers, . _ -)"})
	}
	branch := strings.TrimSpace(body.DefaultBranch)
	if branch == "" {
		branch = "main"
	}
	isPrivate := true
	if body.IsPrivate != nil {
		isPrivate = *body.IsPrivate
	}

	var groupSlug string
	if err := e.Pool.QueryRow(c.Context(), `SELECT slug FROM work_groups WHERE id = $1`, groupID).Scan(&groupSlug); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "work group not found"})
	}
	orgName := "nexus-" + groupSlug

	if e.Git != nil && e.Git.Configured() {
		if err := e.Git.CreateRepo(c.Context(), orgName, name, strings.TrimSpace(body.Description), branch, isPrivate); err != nil {
			return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": "Gitea repo creation failed: " + err.Error()})
		}
		webhookURL := fmt.Sprintf("%s/api/v1/webhooks/gitea", e.Config.BackendPublicURL)
		_ = e.Git.EnsureWebhook(c.Context(), orgName, name, webhookURL, e.Config.GiteaWebhookSecret)
	}

	// Default feed channel: verify caller-supplied channel belongs to this Work Group, or auto-create #<repo>-git
	feedChID := body.FeedChannelID
	if feedChID != nil && *feedChID != "" {
		var validCh bool
		if err := e.Pool.QueryRow(c.Context(), `
			SELECT EXISTS(SELECT 1 FROM channels WHERE id = $1 AND work_group_id = $2 AND kind IN ('text', 'git_feed'))
		`, *feedChID, groupID).Scan(&validCh); err != nil || !validCh {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "feed_channel_id must belong to this work group"})
		}
	} else {
		var ch ChannelDTO
		if err := e.Pool.QueryRow(c.Context(), `
			INSERT INTO channels (work_group_id, kind, visibility, name, topic, created_by)
			VALUES ($1, 'git_feed', 'open', $2, $3, $4)
			RETURNING id, work_group_id, kind, visibility, name, topic, created_at
		`, groupID, strings.ToLower(name)+"-git", "Live Git push, PR & remark stream for "+name, uid).Scan(
			&ch.ID, &ch.WorkGroupID, &ch.Kind, &ch.Visibility, &ch.Name, &ch.Topic, &ch.CreatedAt,
		); err == nil {
			feedChID = &ch.ID
			if e.Hub != nil {
				e.Hub.BroadcastAll("channel.created", ch)
			}
		}
	}

	var r RepoDTO
	var protRaw []byte
	err := e.Pool.QueryRow(c.Context(), `
		INSERT INTO git_repos (work_group_id, name, owner_name, description, default_branch, is_private, feed_channel_id, created_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		RETURNING id, work_group_id, name, owner_name, description, default_branch, is_private, protected_branches, feed_channel_id, created_at
	`, groupID, name, orgName, strings.TrimSpace(body.Description), branch, isPrivate, feedChID, uid).Scan(
		&r.ID, &r.WorkGroupID, &r.Name, &r.OwnerName, &r.Description, &r.DefaultBranch, &r.IsPrivate, &protRaw, &r.FeedChannelID, &r.CreatedAt,
	)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "repository already exists in this group"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to register repo"})
	}
	_ = json.Unmarshal(protRaw, &r.ProtectedBranches)
	r.CloneHTTPURL = fmt.Sprintf("%s/%s/%s.git", e.Config.GiteaPublicURL, r.OwnerName, r.Name)
	r.MyPermission = "maintain"

	// Auto-sync all existing Work Group members to Gitea in background with bounded timeout
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		e.syncAllGroupRepoAccess(ctx, groupID)
	}()

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "git_repo.created",
		TargetType:  "git_repo",
		TargetID:    r.ID,
		Metadata:    map[string]any{"repo": r.Name, "owner": r.OwnerName, "private": r.IsPrivate},
		IPAddress:   c.IP(),
	})
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"repo": r})
}

// UpdateRepo links/updates the live Git feed channel or protected branch settings.
func (e *Env) UpdateRepo(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	repoID := c.Params("repoId")
	_, eff, err := e.resolveRepoAccess(c.Context(), groupID, repoID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if eff != "maintain" {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "maintainer permission required"})
	}

	var body struct {
		Description       *string  `json:"description"`
		FeedChannelID     *string  `json:"feed_channel_id"`
		ClearFeedChannel  bool     `json:"clear_feed_channel"`
		ProtectedBranches []string `json:"protected_branches"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	if body.FeedChannelID != nil && *body.FeedChannelID != "" {
		var validCh bool
		if err := e.Pool.QueryRow(c.Context(), `
			SELECT EXISTS(SELECT 1 FROM channels WHERE id = $1 AND work_group_id = $2 AND kind IN ('text', 'git_feed'))
		`, *body.FeedChannelID, groupID).Scan(&validCh); err != nil || !validCh {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "feed_channel_id must belong to this work group"})
		}
	}

	var protPtr *[]byte
	if body.ProtectedBranches != nil {
		b, _ := json.Marshal(body.ProtectedBranches)
		protPtr = &b
	}

	_, err = e.Pool.Exec(c.Context(), `
		UPDATE git_repos
		SET description        = COALESCE($3, description),
		    feed_channel_id    = CASE WHEN $4 THEN NULL ELSE COALESCE($5, feed_channel_id) END,
		    protected_branches = COALESCE($6::jsonb, protected_branches)
		WHERE id = $1 AND work_group_id = $2
	`, repoID, groupID, body.Description, body.ClearFeedChannel, body.FeedChannelID, protPtr)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to update repo"})
	}
	return c.JSON(fiber.Map{"ok": true})
}

// ListRepoAccess returns who currently has access to a repo (via Work Group role or explicit repo override).
func (e *Env) ListRepoAccess(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	repoID := c.Params("repoId")
	if _, _, err := e.resolveRepoAccess(c.Context(), groupID, repoID, uid, isOwner); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT u.id, u.username, u.display_name, u.is_org_owner,
		       COALESCE(r.name, 'Explicit Access'), COALESCE(r.permissions, 0),
		       COALESCE(gra.permission, ''), gra.synced_at
		FROM users u
		LEFT JOIN group_memberships gm ON gm.user_id = u.id AND gm.work_group_id = $1
		LEFT JOIN roles r ON r.id = gm.role_id
		LEFT JOIN git_repo_access gra ON gra.repo_id = $2 AND gra.user_id = u.id
		WHERE u.is_active = TRUE
		  AND (u.is_org_owner = TRUE OR gm.user_id IS NOT NULL OR gra.user_id IS NOT NULL)
		ORDER BY u.display_name ASC
	`, groupID, repoID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list repo access"})
	}
	defer rows.Close()

	items := []RepoAccessDTO{}
	for rows.Next() {
		var a RepoAccessDTO
		var uOwner bool
		var rolePerms int64
		var explicit string
		if err := rows.Scan(&a.UserID, &a.Username, &a.DisplayName, &uOwner, &a.RoleName, &rolePerms, &explicit, &a.SyncedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		eff := ResolveEffectiveGitPermission(rolePerms, explicit, uOwner)
		if eff == "" {
			continue
		}
		a.Permission = eff
		if explicit != "" {
			a.Source = "explicit"
		} else {
			a.Source = "role"
		}
		items = append(items, a)
	}
	return c.JSON(fiber.Map{"access_list": items})
}

// SetRepoUserAccess grants scoped read/write/maintain access to a specific user who needs the repo, and syncs to Gitea.
func (e *Env) SetRepoUserAccess(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	repoID := c.Params("repoId")
	repo, eff, err := e.resolveRepoAccess(c.Context(), groupID, repoID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if eff != "maintain" {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "maintainer permission required"})
	}

	var body struct {
		UserID     string `json:"user_id"`
		Permission string `json:"permission"`
	}
	if err := c.BodyParser(&body); err != nil || body.UserID == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "user_id and permission required"})
	}
	switch body.Permission {
	case "read", "write", "maintain":
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "permission must be read, write, or maintain"})
	}

	var targetActive bool
	var targetUname string
	if err := e.Pool.QueryRow(c.Context(), `SELECT username, is_active FROM users WHERE id = $1`, body.UserID).Scan(&targetUname, &targetActive); err != nil || !targetActive {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "user not found or deactivated"})
	}

	_, err = e.Pool.Exec(c.Context(), `
		INSERT INTO git_repo_access (repo_id, user_id, permission, synced_at)
		VALUES ($1, $2, $3, NOW())
		ON CONFLICT (repo_id, user_id) DO UPDATE SET permission = EXCLUDED.permission, synced_at = NOW()
	`, repoID, body.UserID, body.Permission)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid user"})
	}

	e.SyncUserReposForGroup(c.Context(), groupID, body.UserID)

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "git_repo.access_granted",
		TargetType:  "git_repo",
		TargetID:    repoID,
		Metadata:    map[string]any{"user_id": body.UserID, "username": targetUname, "permission": body.Permission},
		IPAddress:   c.IP(),
	})

	if repo.FeedChannelID != nil && *repo.FeedChannelID != "" {
		e.postGitFeedCard(c.Context(), *repo.FeedChannelID, uid, fmt.Sprintf("Repo access granted: @%s → %s (%s)", targetUname, repo.Name, body.Permission), map[string]any{
			"event_type": "access_change",
			"repo_id":    repo.ID,
			"repo_name":  repo.Name,
		})
	}
	return c.JSON(fiber.Map{"ok": true})
}

// RemoveRepoUserAccess revokes an explicit per-repo grant and re-syncs Gitea permissions.
func (e *Env) RemoveRepoUserAccess(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	repoID := c.Params("repoId")
	targetUID := c.Params("userId")
	_, eff, err := e.resolveRepoAccess(c.Context(), groupID, repoID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if eff != "maintain" {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "maintainer permission required"})
	}

	_, _ = e.Pool.Exec(c.Context(), `DELETE FROM git_repo_access WHERE repo_id = $1 AND user_id = $2`, repoID, targetUID)
	e.SyncUserReposForGroup(c.Context(), groupID, targetUID)

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "git_repo.access_revoked",
		TargetType:  "git_repo",
		TargetID:    repoID,
		Metadata:    map[string]any{"user_id": targetUID},
		IPAddress:   c.IP(),
	})
	return c.JSON(fiber.Map{"ok": true})
}

// GetMyGitProfile returns the current user's Gitea username and stored SSH key.
func (e *Env) GetMyGitProfile(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	giteaUname, _ := e.ensureUserGiteaAccount(c.Context(), uid)
	var sshKey string
	_ = e.Pool.QueryRow(c.Context(), `SELECT ssh_public_key FROM git_accounts WHERE user_id = $1`, uid).Scan(&sshKey)
	return c.JSON(fiber.Map{
		"gitea_username": giteaUname,
		"ssh_public_key": sshKey,
		"gitea_url":      e.Config.GiteaPublicURL,
	})
}

// AddMySSHKey saves the user's SSH public key and pushes it to Gitea for git clone/push access.
func (e *Env) AddMySSHKey(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var body struct {
		Title     string `json:"title"`
		PublicKey string `json:"public_key"`
	}
	if err := c.BodyParser(&body); err != nil || !strings.HasPrefix(strings.TrimSpace(body.PublicKey), "ssh-") {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "valid ssh-ed25519 / ssh-rsa public key required"})
	}
	giteaUname, err := e.ensureUserGiteaAccount(c.Context(), uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to provision git account"})
	}

	keyTrimmed := strings.TrimSpace(body.PublicKey)
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = "Nexus Key"
	}

	if e.Git != nil && e.Git.Configured() {
		if err := e.Git.AddSSHKey(c.Context(), giteaUname, title, keyTrimmed); err != nil && !strings.Contains(err.Error(), "422") {
			return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": "Gitea rejected SSH key: " + err.Error()})
		}
	}

	_, _ = e.Pool.Exec(c.Context(), `UPDATE git_accounts SET ssh_public_key = $2, updated_at = NOW() WHERE user_id = $1`, uid, keyTrimmed)
	return c.JSON(fiber.Map{"ok": true})
}

// GetRepoBranches returns all branches of a repo from Gitea.
func (e *Env) GetRepoBranches(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, _, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if e.Git == nil || !e.Git.Configured() {
		return c.JSON(fiber.Map{"branches": []gitclient.BranchInfo{{Name: repo.DefaultBranch}}, "offline": true})
	}
	branches, err := e.Git.ListBranches(c.Context(), repo.OwnerName, repo.Name)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(fiber.Map{"branches": branches})
}

// GetRepoTree returns directory entries at ?ref=...&path=... for the active worktree viewer.
func (e *Env) GetRepoTree(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, _, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	ref := c.Query("ref", repo.DefaultBranch)
	dirPath := c.Query("path", "")
	if e.Git == nil || !e.Git.Configured() {
		return c.JSON(fiber.Map{"entries": []gitclient.TreeEntry{}, "offline": true})
	}
	entries, err := e.Git.ListContents(c.Context(), repo.OwnerName, repo.Name, ref, dirPath)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(fiber.Map{"entries": entries})
}

// GetRepoFile fetches decoded file contents for viewing or in-browser editing.
func (e *Env) GetRepoFile(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, _, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	ref := c.Query("ref", repo.DefaultBranch)
	filePath := c.Query("path")
	if filePath == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "path is required"})
	}
	if e.Git == nil || !e.Git.Configured() {
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "Gitea is not configured"})
	}
	file, err := e.Git.GetFile(c.Context(), repo.OwnerName, repo.Name, ref, filePath)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(fiber.Map{"file": file})
}

// CommitRepoFile commits file edits straight from the browser (respecting protected branches).
func (e *Env) CommitRepoFile(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, eff, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if eff != "write" && eff != "maintain" {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "write or maintain access required to commit"})
	}

	var body struct {
		Branch  string `json:"branch"`
		Path    string `json:"path"`
		Content string `json:"content"`
		Message string `json:"message"`
		SHA     string `json:"sha"`
	}
	if err := c.BodyParser(&body); err != nil || body.Path == "" || strings.TrimSpace(body.Message) == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "path and commit message are required"})
	}
	if body.Branch == "" {
		body.Branch = repo.DefaultBranch
	}

	for _, prot := range repo.ProtectedBranches {
		if prot == body.Branch && eff != "maintain" {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "branch " + body.Branch + " is protected: open a Pull Request instead"})
		}
	}
	if e.Git == nil || !e.Git.Configured() {
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "Gitea is not configured"})
	}

	var uname, dname, email string
	_ = e.Pool.QueryRow(c.Context(), `SELECT username, display_name, email FROM users WHERE id = $1`, uid).Scan(&uname, &dname, &email)

	if err := e.Git.CommitFile(c.Context(), repo.OwnerName, repo.Name, body.Branch, body.Path, body.Content, body.Message, body.SHA, dname, email); err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: repo.WorkGroupID,
		Action:      "git_repo.file_committed",
		TargetType:  "git_repo",
		TargetID:    repo.ID,
		Metadata:    map[string]any{"repo": repo.Name, "branch": body.Branch, "path": body.Path, "message": body.Message},
		IPAddress:   c.IP(),
	})
	return c.JSON(fiber.Map{"committed": true})
}

// GetRepoCommits fetches commit history for a branch.
func (e *Env) GetRepoCommits(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, _, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	branch := c.Query("branch", repo.DefaultBranch)
	if e.Git == nil || !e.Git.Configured() {
		return c.JSON(fiber.Map{"commits": []gitclient.CommitInfo{}, "offline": true})
	}
	commits, err := e.Git.ListCommits(c.Context(), repo.OwnerName, repo.Name, branch)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(fiber.Map{"commits": commits})
}

// GetCommitDiff fetches unified raw diff text for a commit SHA.
func (e *Env) GetCommitDiff(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, _, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	sha := c.Params("sha")
	if e.Git == nil || !e.Git.Configured() {
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "Gitea is not configured"})
	}
	diff, err := e.Git.GetCommitDiff(c.Context(), repo.OwnerName, repo.Name, sha)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(fiber.Map{"diff": diff})
}

// ListPullRequests lists open/closed PRs for a repo.
func (e *Env) ListPullRequests(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, _, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if e.Git == nil || !e.Git.Configured() {
		return c.JSON(fiber.Map{"pull_requests": []gitclient.PullRequestInfo{}, "offline": true})
	}
	prs, err := e.Git.ListPullRequests(c.Context(), repo.OwnerName, repo.Name, c.Query("state", "open"))
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(fiber.Map{"pull_requests": prs})
}

// CreatePullRequest opens a Pull Request between two branches.
func (e *Env) CreatePullRequest(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, eff, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if eff != "write" && eff != "maintain" {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "write access required"})
	}
	var body struct {
		Title string `json:"title"`
		Body  string `json:"body"`
		Head  string `json:"head"`
		Base  string `json:"base"`
	}
	if err := c.BodyParser(&body); err != nil || strings.TrimSpace(body.Title) == "" || body.Head == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "title and head branch required"})
	}
	if body.Base == "" {
		body.Base = repo.DefaultBranch
	}
	if e.Git == nil || !e.Git.Configured() {
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "Gitea is not configured"})
	}
	pr, err := e.Git.CreatePullRequest(c.Context(), repo.OwnerName, repo.Name, body.Title, body.Body, body.Head, body.Base)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"pull_request": pr})
}

// MergePullRequest merges an approved Pull Request (requires Maintainer role).
func (e *Env) MergePullRequest(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, eff, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if eff != "maintain" {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "maintainer permission required to merge"})
	}
	prNum, err := c.ParamsInt("prNumber")
	if err != nil || prNum <= 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid PR number"})
	}
	if e.Git == nil || !e.Git.Configured() {
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "Gitea is not configured"})
	}
	if err := e.Git.MergePullRequest(c.Context(), repo.OwnerName, repo.Name, prNum, "squash"); err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: repo.WorkGroupID,
		Action:      "git_pr.merged",
		TargetType:  "git_repo",
		TargetID:    repo.ID,
		Metadata:    map[string]any{"repo": repo.Name, "pr_number": prNum},
		IPAddress:   c.IP(),
	})
	return c.JSON(fiber.Map{"merged": true})
}

// ListCodeRemarks lists inline line-by-line code review comments on commits, files, or PRs.
func (e *Env) ListCodeRemarks(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, _, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	refType := c.Query("ref_type")
	refID := c.Query("ref_id")

	rows, err := e.Pool.Query(c.Context(), `
		SELECT r.id, r.repo_id, r.author_id, COALESCE(u.username, 'member'), r.ref_type, r.ref_id,
		       r.file_path, r.line_number, r.body, r.resolved, r.created_at
		FROM git_code_remarks r
		LEFT JOIN users u ON u.id = r.author_id
		WHERE r.repo_id = $1
		  AND ($2 = '' OR r.ref_type = $2)
		  AND ($3 = '' OR r.ref_id = $3)
		ORDER BY r.line_number ASC, r.created_at ASC
	`, repo.ID, refType, refID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list code remarks"})
	}
	defer rows.Close()

	items := []CodeRemarkDTO{}
	for rows.Next() {
		var cr CodeRemarkDTO
		if err := rows.Scan(&cr.ID, &cr.RepoID, &cr.AuthorID, &cr.AuthorUsername, &cr.RefType, &cr.RefID, &cr.FilePath, &cr.LineNumber, &cr.Body, &cr.Resolved, &cr.CreatedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		items = append(items, cr)
	}
	return c.JSON(fiber.Map{"remarks": items})
}

// CreateCodeRemark adds an inline code remark and optionally streams it to the repo's linked feed channel.
func (e *Env) CreateCodeRemark(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, _, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		RefType    string `json:"ref_type"`
		RefID      string `json:"ref_id"`
		FilePath   string `json:"file_path"`
		LineNumber int    `json:"line_number"`
		Body       string `json:"body"`
	}
	if err := c.BodyParser(&body); err != nil || strings.TrimSpace(body.Body) == "" || body.FilePath == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "file_path and body required"})
	}
	if body.RefType == "" {
		body.RefType = "commit"
	}

	var cr CodeRemarkDTO
	err = e.Pool.QueryRow(c.Context(), `
		INSERT INTO git_code_remarks (repo_id, author_id, ref_type, ref_id, file_path, line_number, body)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id, repo_id, author_id, ref_type, ref_id, file_path, line_number, body, resolved, created_at
	`, repo.ID, uid, body.RefType, body.RefID, body.FilePath, body.LineNumber, strings.TrimSpace(body.Body)).Scan(
		&cr.ID, &cr.RepoID, &cr.AuthorID, &cr.RefType, &cr.RefID, &cr.FilePath, &cr.LineNumber, &cr.Body, &cr.Resolved, &cr.CreatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "failed to save code remark"})
	}
	_ = e.Pool.QueryRow(c.Context(), `SELECT username FROM users WHERE id = $1`, uid).Scan(&cr.AuthorUsername)

	if repo.FeedChannelID != nil && *repo.FeedChannelID != "" {
		e.postGitFeedCard(c.Context(), *repo.FeedChannelID, uid,
			fmt.Sprintf("@%s remarked on %s (%s:%d): %s", cr.AuthorUsername, repo.Name, cr.FilePath, cr.LineNumber, cr.Body),
			map[string]any{"event_type": "code_remark", "repo_id": repo.ID, "repo_name": repo.Name, "file_path": cr.FilePath, "line": cr.LineNumber},
		)
	}
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"remark": cr})
}

// ToggleCodeRemarkResolve marks a code remark resolved or reopened.
func (e *Env) ToggleCodeRemarkResolve(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	repo, _, err := e.resolveRepoAccess(c.Context(), c.Params("groupId"), c.Params("repoId"), uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	var resolved bool
	err = e.Pool.QueryRow(c.Context(), `
		UPDATE git_code_remarks SET resolved = NOT resolved WHERE id = $1 AND repo_id = $2 RETURNING resolved
	`, c.Params("remarkId"), repo.ID).Scan(&resolved)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "remark not found"})
	}
	return c.JSON(fiber.Map{"resolved": resolved})
}

// ListPushEvents returns immutable Git push history for a repo or globally for the Org Owner.
func (e *Env) ListPushEvents(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	repoID := c.Params("repoId")

	if groupID != "" {
		if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermGitRead); err != nil {
			return handleRBACErr(c, err)
		}
	} else if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only organization owner can view global Git push history"})
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT gpe.id, gpe.repo_id, gr.name, gpe.work_group_id, gpe.actor_username, gpe.event_type,
		       gpe.branch, gpe.before_sha, gpe.after_sha, gpe.commit_count, gpe.commits_json,
		       gpe.pr_number, gpe.pr_title, gpe.created_at
		FROM git_push_events gpe
		JOIN git_repos gr ON gr.id = gpe.repo_id
		WHERE ($1 = '' OR gpe.work_group_id::text = $1)
		  AND ($2 = '' OR gpe.repo_id::text = $2)
		ORDER BY gpe.created_at DESC
		LIMIT 100
	`, groupID, repoID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list push events"})
	}
	defer rows.Close()

	events := []PushEventDTO{}
	for rows.Next() {
		var ev PushEventDTO
		if err := rows.Scan(
			&ev.ID, &ev.RepoID, &ev.RepoName, &ev.WorkGroupID, &ev.ActorUsername, &ev.EventType,
			&ev.Branch, &ev.BeforeSHA, &ev.AfterSHA, &ev.CommitCount, &ev.Commits, &ev.PRNumber, &ev.PRTitle, &ev.CreatedAt,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		events = append(events, ev)
	}
	return c.JSON(fiber.Map{"push_events": events})
}

// ListTaskGitLinks returns Git commits & PRs automatically linked to a Task via #CODE-N.
func (e *Env) ListTaskGitLinks(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	taskID := c.Params("taskId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewTasks); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT l.id, l.task_id, l.repo_id, gr.name, l.commit_sha, l.commit_message, l.pr_number, l.author_username, l.created_at
		FROM task_git_links l
		JOIN git_repos gr ON gr.id = l.repo_id
		WHERE l.task_id = $1 AND gr.work_group_id = $2
		ORDER BY l.created_at DESC
	`, taskID, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list git links"})
	}
	defer rows.Close()

	items := []TaskGitLinkDTO{}
	for rows.Next() {
		var l TaskGitLinkDTO
		if err := rows.Scan(&l.ID, &l.TaskID, &l.RepoID, &l.RepoName, &l.CommitSHA, &l.CommitMessage, &l.PRNumber, &l.AuthorUsername, &l.CreatedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		items = append(items, l)
	}
	return c.JSON(fiber.Map{"git_links": items})
}

// HandleGiteaWebhook receives HMAC-SHA256 signed Gitea events, records push history, links #TASK codes, and streams cards into the linked channel.
func (e *Env) HandleGiteaWebhook(c *fiber.Ctx) error {
	rawBody := c.Body()
	if !VerifyGiteaSignature(e.Config.GiteaWebhookSecret, c.Get("X-Gitea-Signature"), rawBody) {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid webhook signature"})
	}

	eventHeader := c.Get("X-Gitea-Event")
	var payload struct {
		Ref        string `json:"ref"`
		Before     string `json:"before"`
		After      string `json:"after"`
		Action     string `json:"action"`
		Repository struct {
			Name  string `json:"name"`
			Owner struct {
				Username string `json:"username"`
			} `json:"owner"`
		} `json:"repository"`
		Pusher struct {
			Username string `json:"username"`
		} `json:"pusher"`
		Sender struct {
			Username string `json:"username"`
		} `json:"sender"`
		Commits []struct {
			ID      string `json:"id"`
			Message string `json:"message"`
			Author  struct {
				Username string `json:"username"`
				Name     string `json:"name"`
			} `json:"author"`
		} `json:"commits"`
		PullRequest *struct {
			Number int    `json:"number"`
			Title  string `json:"title"`
			Merged bool   `json:"merged"`
			Head   struct {
				Ref string `json:"ref"`
			} `json:"head"`
			Base   struct {
				Ref string `json:"ref"`
			} `json:"base"`
		} `json:"pull_request"`
	}
	if err := json.Unmarshal(rawBody, &payload); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid webhook payload"})
	}

	var repoID, groupID string
	var feedChID *string
	err := e.Pool.QueryRow(c.Context(), `
		SELECT id, work_group_id, feed_channel_id
		FROM git_repos
		WHERE owner_name = $1 AND name = $2
	`, payload.Repository.Owner.Username, payload.Repository.Name).Scan(&repoID, &groupID, &feedChID)
	if err != nil {
		return c.JSON(fiber.Map{"ignored": true})
	}

	actor := payload.Pusher.Username
	if actor == "" {
		actor = payload.Sender.Username
	}
	branch := strings.TrimPrefix(payload.Ref, "refs/heads/")
	eventType := eventHeader
	if eventType == "" {
		eventType = "push"
	}
	if payload.PullRequest != nil {
		if payload.PullRequest.Merged {
			eventType = "merge"
		} else {
			eventType = "pull_request"
		}
		branch = payload.PullRequest.Head.Ref
	} else if strings.Trim(payload.After, "0") == "" && payload.Before != "" {
		eventType = "branch_delete"
	}

	commitsJSON, _ := json.Marshal(payload.Commits)
	var prNum *int
	prTitle := ""
	if payload.PullRequest != nil {
		prNum = &payload.PullRequest.Number
		prTitle = payload.PullRequest.Title
	}

	_, _ = e.Pool.Exec(c.Context(), `
		INSERT INTO git_push_events (repo_id, work_group_id, actor_username, event_type, branch, before_sha, after_sha, commit_count, commits_json, pr_number, pr_title)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)
	`, repoID, groupID, actor, eventType, branch, payload.Before, payload.After, len(payload.Commits), commitsJSON, prNum, prTitle)

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		WorkGroupID: groupID,
		Action:      "git." + eventType,
		TargetType:  "git_repo",
		TargetID:    repoID,
		Metadata:    map[string]any{"actor": actor, "branch": branch, "commits": len(payload.Commits), "after": payload.After},
		IPAddress:   c.IP(),
	})

	// Link #TASK codes from commits & PR titles directly to Task cards (idempotent on webhook retries)
	codeSeen := map[string]bool{}
	var allTaskCodes []string
	for _, cm := range payload.Commits {
		for _, code := range ExtractTaskCodes(cm.Message) {
			if !codeSeen[code] {
				codeSeen[code] = true
				allTaskCodes = append(allTaskCodes, code)
			}
			_, _ = e.Pool.Exec(c.Context(), `
				INSERT INTO task_git_links (task_id, repo_id, commit_sha, commit_message, author_username)
				SELECT t.id, $2, $3, $4, $5
				FROM tasks t
				WHERE t.work_group_id = $6 AND t.code = $1 AND t.deleted_at IS NULL
				  AND NOT EXISTS (
				      SELECT 1 FROM task_git_links l
				      WHERE l.task_id = t.id AND l.repo_id = $2 AND l.commit_sha = $3 AND $3 <> ''
				  )
			`, code, repoID, cm.ID, cm.Message, actor, groupID)
		}
	}
	if payload.PullRequest != nil {
		for _, code := range ExtractTaskCodes(payload.PullRequest.Title) {
			if !codeSeen[code] {
				codeSeen[code] = true
				allTaskCodes = append(allTaskCodes, code)
			}
			_, _ = e.Pool.Exec(c.Context(), `
				INSERT INTO task_git_links (task_id, repo_id, commit_message, pr_number, author_username)
				SELECT t.id, $2, $3, $4, $5
				FROM tasks t
				WHERE t.work_group_id = $6 AND t.code = $1 AND t.deleted_at IS NULL
				  AND NOT EXISTS (
				      SELECT 1 FROM task_git_links l
				      WHERE l.task_id = t.id AND l.repo_id = $2 AND l.pr_number = $4
				  )
			`, code, repoID, payload.PullRequest.Title, payload.PullRequest.Number, actor, groupID)
		}
	}

	if payload.PullRequest != nil && payload.PullRequest.Merged {
		e.fireAutomations(groupID, "git.pr_merged", map[string]string{
			"actor":     actor,
			"repo":      payload.Repository.Name,
			"branch":    payload.PullRequest.Base.Ref,
			"pr_number": fmt.Sprintf("%d", payload.PullRequest.Number),
			"title":     payload.PullRequest.Title,
			"task_code": strings.Join(allTaskCodes, ", "),
		}, allTaskCodes)
	} else if eventType == "push" {
		e.fireAutomations(groupID, "git.push", map[string]string{
			"actor":     actor,
			"repo":      payload.Repository.Name,
			"branch":    branch,
			"title":     fmt.Sprintf("%d commit(s) pushed to %s/%s", len(payload.Commits), payload.Repository.Name, branch),
			"task_code": strings.Join(allTaskCodes, ", "),
		}, allTaskCodes)
	}

	// Post live Git feed card in the linked channel
	if feedChID != nil && *feedChID != "" {
		summary := fmt.Sprintf("@%s pushed %d commit(s) to %s/%s", actor, len(payload.Commits), payload.Repository.Name, branch)
		if payload.PullRequest != nil {
			summary = fmt.Sprintf("@%s %s PR #%d on %s: %s", actor, payload.Action, payload.PullRequest.Number, payload.Repository.Name, payload.PullRequest.Title)
		} else if eventType == "branch_delete" {
			summary = fmt.Sprintf("@%s deleted branch %s in %s", actor, branch, payload.Repository.Name)
		}
		e.postGitFeedCard(c.Context(), *feedChID, "", summary, map[string]any{
			"event_type": eventType,
			"repo_id":    repoID,
			"repo_name":  payload.Repository.Name,
			"branch":     branch,
			"after_sha":  payload.After,
			"actor":      actor,
		})
	}

	return c.JSON(fiber.Map{"ok": true})
}

func (e *Env) postGitFeedCard(ctx context.Context, channelID, authorID, body string, meta map[string]any) {
	metaBytes, _ := json.Marshal(meta)
	var authorPtr *string
	if authorID != "" {
		authorPtr = &authorID
	}

	var m MessageDTO
	err := e.Pool.QueryRow(ctx, `
		INSERT INTO messages (channel_id, author_id, kind, body, metadata_json)
		VALUES ($1, $2, 'git_event', $3, $4::jsonb)
		RETURNING id, channel_id, author_id, parent_message_id, kind, body, metadata_json, edited_at, created_at
	`, channelID, authorPtr, body, metaBytes).Scan(
		&m.ID, &m.ChannelID, &m.AuthorID, &m.ParentMessageID, &m.Kind, &m.Body, &m.Metadata, &m.EditedAt, &m.CreatedAt,
	)
	if err != nil {
		return
	}
	m.AuthorUsername = "git-bot"
	m.AuthorName = "Git Activity"
	if authorID != "" {
		_ = e.Pool.QueryRow(ctx, `SELECT username, display_name FROM users WHERE id = $1`, authorID).Scan(&m.AuthorUsername, &m.AuthorName)
	}
	m.Reactions = []ReactionSummary{}
	if e.Hub != nil {
		e.Hub.BroadcastChannel(channelID, "message.created", m)
	}
}
