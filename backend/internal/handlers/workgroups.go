package handlers

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

var slugSanitizer = regexp.MustCompile(`[^a-z0-9-]+`)

// WorkGroupSummary describes a Work Group and the current user's effective permissions inside it.
type WorkGroupSummary struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Slug           string `json:"slug"`
	Description    string `json:"description"`
	Visibility     string `json:"visibility"`
	EffectivePerms int64  `json:"effective_permissions"`
	IsMember       bool   `json:"is_member"`
	RoleName       string `json:"role_name"`
	RoleColor      string `json:"role_color"`
	RolePosition   int    `json:"role_position"`
}

// ListWorkGroups returns all open Work Groups plus any private Work Groups the user belongs to (or all for Org Owner).
func (e *Env) ListWorkGroups(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)

	rows, err := e.Pool.Query(c.Context(), `
		SELECT wg.id, wg.name, wg.slug, wg.description, wg.visibility,
		       COALESCE(r.permissions, 0) AS member_perms,
		       (gm.user_id IS NOT NULL) AS is_member,
		       COALESCE(r.name, '') AS role_name,
		       COALESCE(r.color, '') AS role_color,
		       COALESCE(r.position, 0) AS role_position
		FROM work_groups wg
		LEFT JOIN group_memberships gm ON gm.work_group_id = wg.id AND gm.user_id = $1
		LEFT JOIN roles r ON r.id = gm.role_id
		WHERE wg.archived_at IS NULL
		  AND ($2 = TRUE OR wg.visibility = 'open' OR gm.user_id IS NOT NULL)
		ORDER BY wg.created_at ASC
	`, uid, isOwner)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list work groups"})
	}
	defer rows.Close()

	groups := []WorkGroupSummary{}
	for rows.Next() {
		var g WorkGroupSummary
		if err := rows.Scan(&g.ID, &g.Name, &g.Slug, &g.Description, &g.Visibility, &g.EffectivePerms, &g.IsMember, &g.RoleName, &g.RoleColor, &g.RolePosition); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		if isOwner {
			g.EffectivePerms = rbac.PermAdministrator
			g.RoleName = "Org Owner"
			g.RoleColor = "#f59e0b"
			if g.RolePosition < 100 {
				g.RolePosition = 100
			}
		} else if !g.IsMember && g.Visibility == "open" {
			g.EffectivePerms = rbac.OpenGroupBaseline
			g.RoleName = "Open Access"
			g.RoleColor = "#71717a"
		}
		groups = append(groups, g)
	}
	return c.JSON(fiber.Map{
		"work_groups":        groups,
		"permission_catalog": rbac.Catalog,
	})
}

// CreateWorkGroup creates a Work Group, seeds default Discord-style roles, and makes the creator Group Admin.
func (e *Env) CreateWorkGroup(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var body struct {
		Name        string `json:"name"`
		Slug        string `json:"slug"`
		Description string `json:"description"`
		Visibility  string `json:"visibility"`
		StarterPack string `json:"starter_pack"` // "", "engineering", "creative"
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	name := strings.TrimSpace(body.Name)
	if name == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "work group name is required"})
	}
	slug := strings.TrimSpace(strings.ToLower(body.Slug))
	if slug == "" {
		slug = strings.ReplaceAll(strings.ToLower(name), " ", "-")
	}
	slug = strings.Trim(slugSanitizer.ReplaceAllString(slug, "-"), "-")
	if slug == "" {
		slug = "group"
	}

	vis := body.Visibility
	if vis == "" {
		vis = "open"
	}
	if vis != "open" && vis != "private" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "visibility must be open or private"})
	}
	starterPack := strings.TrimSpace(strings.ToLower(body.StarterPack))
	switch starterPack {
	case "", "engineering", "creative":
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "starter_pack must be engineering, creative, or empty"})
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	var g WorkGroupSummary
	err = tx.QueryRow(c.Context(), `
		INSERT INTO work_groups (name, slug, description, visibility, created_by)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id, name, slug, description, visibility
	`, name, slug, strings.TrimSpace(body.Description), vis, uid).Scan(&g.ID, &g.Name, &g.Slug, &g.Description, &g.Visibility)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "a work group with that slug already exists"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create work group"})
	}

	var adminRoleID string
	for _, preset := range rbac.DefaultWorkGroupRoles() {
		var roleID string
		err = tx.QueryRow(c.Context(), `
			INSERT INTO roles (work_group_id, name, color, permissions, position, is_default)
			VALUES ($1, $2, $3, $4, $5, $6)
			RETURNING id
		`, g.ID, preset.Name, preset.Color, preset.Permissions, preset.Position, preset.IsDefault).Scan(&roleID)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to seed group roles"})
		}
		if preset.Name == "Group Admin" {
			adminRoleID = roleID
		}
	}

	if _, err := tx.Exec(c.Context(), `
		INSERT INTO group_memberships (work_group_id, user_id, role_id) VALUES ($1, $2, $3)
	`, g.ID, uid, adminRoleID); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to assign creator membership"})
	}

	welcomeDoc := map[string]any{
		"type": "doc",
		"content": []map[string]any{
			{
				"type":    "heading",
				"attrs":   map[string]any{"level": 1},
				"content": []map[string]any{{"type": "text", "text": "Welcome to " + name}},
			},
			{
				"type":    "paragraph",
				"content": []map[string]any{{"type": "text", "text": "Use this Work Group to collaborate on Notion-style docs, track tasks with deadlines, and manage team access."}},
			},
		},
	}
	welcomeBytes, _ := json.Marshal(welcomeDoc)
	_, _ = tx.Exec(c.Context(), `
		INSERT INTO pages (work_group_id, title, icon, content_json, created_by, updated_by)
		VALUES ($1, $2, 'overview', $3::jsonb, $4, $4)
	`, g.ID, "Overview & Notes", welcomeBytes, uid)

	// Seed default #general text channel and General Voice room for this Work Group.
	_, _ = tx.Exec(c.Context(), `
		INSERT INTO channels (work_group_id, kind, visibility, name, topic, created_by)
		VALUES ($1, 'text', 'open', 'general', 'Team chat and updates', $2),
		       ($1, 'voice', 'open', 'General Voice', 'Drop-in audio, video & screen sharing', $2)
	`, g.ID, uid)

	// Optional Phase 6 Onboarding Starter Pack (pages + starter sprint/shoot/bug tasks).
	seedWorkGroupStarterPack(c.Context(), tx, g.ID, uid, starterPack)

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	g.EffectivePerms = rbac.PermAdministrator
	g.IsMember = true

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: g.ID,
		Action:      "work_group.created",
		TargetType:  "work_group",
		TargetID:    g.ID,
		Metadata:    map[string]any{"name": g.Name, "visibility": g.Visibility},
		IPAddress:   c.IP(),
	})

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"work_group": g})
}

// UpdateWorkGroup edits a Work Group's name, description, visibility, or archived state.
func (e *Env) UpdateWorkGroup(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageGroup); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Name        *string `json:"name"`
		Description *string `json:"description"`
		Visibility  *string `json:"visibility"`
		Archive     bool    `json:"archive"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	if body.Visibility != nil && *body.Visibility != "open" && *body.Visibility != "private" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "visibility must be open or private"})
	}
	if body.Name != nil && strings.TrimSpace(*body.Name) == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "name cannot be empty"})
	}

	var g WorkGroupSummary
	err := e.Pool.QueryRow(c.Context(), `
		UPDATE work_groups
		SET name        = COALESCE(NULLIF(TRIM($2), ''), name),
		    description = COALESCE($3, description),
		    visibility  = COALESCE($4, visibility),
		    archived_at = CASE WHEN $5 THEN NOW() ELSE archived_at END,
		    updated_at  = NOW()
		WHERE id = $1 AND archived_at IS NULL
		RETURNING id, name, slug, description, visibility
	`, groupID, body.Name, body.Description, body.Visibility, body.Archive).Scan(
		&g.ID, &g.Name, &g.Slug, &g.Description, &g.Visibility,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "work group not found"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "work_group.updated",
		TargetType:  "work_group",
		TargetID:    groupID,
		Metadata:    map[string]any{"visibility": g.Visibility, "archived": body.Archive},
		IPAddress:   c.IP(),
	})

	return c.JSON(fiber.Map{"work_group": g})
}

// ListRoles returns all Discord-style roles defined in a Work Group.
func (e *Env) ListRoles(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewGroup); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, work_group_id, name, color, permissions, position, is_default
		FROM roles WHERE work_group_id = $1 ORDER BY position DESC, name ASC
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list roles"})
	}
	defer rows.Close()

	type roleDTO struct {
		ID          string `json:"id"`
		WorkGroupID string `json:"work_group_id"`
		Name        string `json:"name"`
		Color       string `json:"color"`
		Permissions int64  `json:"permissions"`
		Position    int    `json:"position"`
		IsDefault   bool   `json:"is_default"`
	}
	roles := []roleDTO{}
	for rows.Next() {
		var r roleDTO
		if err := rows.Scan(&r.ID, &r.WorkGroupID, &r.Name, &r.Color, &r.Permissions, &r.Position, &r.IsDefault); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		roles = append(roles, r)
	}
	return c.JSON(fiber.Map{"roles": roles})
}

// CreateRole creates a custom Discord-style role with bitmask permissions inside a Work Group.
func (e *Env) CreateRole(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermManageRoles, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}

	var body struct {
		Name        string `json:"name"`
		Color       string `json:"color"`
		Permissions int64  `json:"permissions"`
		Position    int    `json:"position"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	if !rbac.CanGrantPermissions(access.Permissions, body.Permissions, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "cannot grant permissions you do not hold"})
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "role name is required"})
	}
	color := strings.TrimSpace(body.Color)
	if color == "" {
		color = "#6366f1"
	}

	var id string
	err = e.Pool.QueryRow(c.Context(), `
		INSERT INTO roles (work_group_id, name, color, permissions, position)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id
	`, groupID, name, color, body.Permissions, body.Position).Scan(&id)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create role"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "role.created",
		TargetType:  "role",
		TargetID:    id,
		Metadata:    map[string]any{"name": name, "permissions": body.Permissions},
		IPAddress:   c.IP(),
	})

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{
		"role": fiber.Map{
			"id":            id,
			"work_group_id": groupID,
			"name":          name,
			"color":         color,
			"permissions":   body.Permissions,
			"position":      body.Position,
		},
	})
}

// UpdateRole edits a role's name, color, position, or permission bitmask.
func (e *Env) UpdateRole(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	roleID := c.Params("roleId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermManageRoles, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}

	var body struct {
		Name        *string `json:"name"`
		Color       *string `json:"color"`
		Permissions *int64  `json:"permissions"`
		Position    *int    `json:"position"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	if body.Permissions != nil && !rbac.CanGrantPermissions(access.Permissions, *body.Permissions, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "cannot grant permissions you do not hold"})
	}

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE roles
		SET name        = COALESCE($3, name),
		    color       = COALESCE($4, color),
		    permissions = COALESCE($5, permissions),
		    position    = COALESCE($6, position)
		WHERE id = $1 AND work_group_id = $2
	`, roleID, groupID, body.Name, body.Color, body.Permissions, body.Position)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "role not found"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "role.updated",
		TargetType:  "role",
		TargetID:    roleID,
		Metadata:    map[string]any{"permissions": body.Permissions},
		IPAddress:   c.IP(),
	})
	if body.Permissions != nil {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			e.syncAllGroupRepoAccess(ctx, groupID)
		}()
	}
	return c.JSON(fiber.Map{"ok": true})
}

// DeleteRole deletes a custom role if it is not default and has no assigned members.
func (e *Env) DeleteRole(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	roleID := c.Params("roleId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageRoles); err != nil {
		return handleRBACErr(c, err)
	}

	var isDefault bool
	if err := e.Pool.QueryRow(c.Context(), `SELECT is_default FROM roles WHERE id = $1 AND work_group_id = $2`, roleID, groupID).Scan(&isDefault); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "role not found"})
	}
	if isDefault {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "cannot delete the default group role"})
	}

	var memberCount int
	_ = e.Pool.QueryRow(c.Context(), `SELECT COUNT(*) FROM group_memberships WHERE role_id = $1`, roleID).Scan(&memberCount)
	if memberCount > 0 {
		return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "reassign members before deleting this role"})
	}

	_, err := e.Pool.Exec(c.Context(), `DELETE FROM roles WHERE id = $1 AND work_group_id = $2`, roleID, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to delete role"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "role.deleted",
		TargetType:  "role",
		TargetID:    roleID,
		IPAddress:   c.IP(),
	})
	return c.JSON(fiber.Map{"deleted": true})
}

// ListMembers lists all members in a Work Group along with their assigned role.
func (e *Env) ListMembers(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewGroup); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT u.id, u.email, u.username, u.display_name, u.avatar_url, u.status,
		       r.id, r.name, r.color, r.permissions, r.position
		FROM group_memberships gm
		JOIN users u ON u.id = gm.user_id
		JOIN roles r ON r.id = gm.role_id
		WHERE gm.work_group_id = $1
		ORDER BY r.position DESC, u.display_name ASC
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list members"})
	}
	defer rows.Close()

	type memberDTO struct {
		UserID       string `json:"user_id"`
		Email        string `json:"email"`
		Username     string `json:"username"`
		DisplayName  string `json:"display_name"`
		AvatarURL    string `json:"avatar_url"`
		Status       string `json:"status"`
		RoleID       string `json:"role_id"`
		RoleName     string `json:"role_name"`
		RoleColor    string `json:"role_color"`
		Permissions  int64  `json:"permissions"`
		RolePosition int    `json:"role_position"`
	}
	members := []memberDTO{}
	for rows.Next() {
		var m memberDTO
		if err := rows.Scan(&m.UserID, &m.Email, &m.Username, &m.DisplayName, &m.AvatarURL, &m.Status, &m.RoleID, &m.RoleName, &m.RoleColor, &m.Permissions, &m.RolePosition); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		members = append(members, m)
	}
	return c.JSON(fiber.Map{"members": members})
}

// AssignMember adds a user to a Work Group or updates their Discord-style role.
func (e *Env) AssignMember(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageUsers); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		UserID string `json:"user_id"`
		RoleID string `json:"role_id"`
	}
	if err := c.BodyParser(&body); err != nil || body.UserID == "" || body.RoleID == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "user_id and role_id are required"})
	}

	var validRole bool
	if err := e.Pool.QueryRow(c.Context(), `SELECT EXISTS(SELECT 1 FROM roles WHERE id = $1 AND work_group_id = $2)`, body.RoleID, groupID).Scan(&validRole); err != nil || !validRole {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid role for this work group"})
	}

	_, err := e.Pool.Exec(c.Context(), `
		INSERT INTO group_memberships (work_group_id, user_id, role_id)
		VALUES ($1, $2, $3)
		ON CONFLICT (work_group_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id
	`, groupID, body.UserID, body.RoleID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to assign member"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "member.role_assigned",
		TargetType:  "user",
		TargetID:    body.UserID,
		Metadata:    map[string]any{"role_id": body.RoleID},
		IPAddress:   c.IP(),
	})
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		e.SyncUserReposForGroup(ctx, groupID, body.UserID)
	}()
	return c.JSON(fiber.Map{"ok": true})
}

// RemoveMember removes a user from a Work Group.
func (e *Env) RemoveMember(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	targetUserID := c.Params("userId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageUsers); err != nil {
		return handleRBACErr(c, err)
	}

	cmd, err := e.Pool.Exec(c.Context(), `DELETE FROM group_memberships WHERE work_group_id = $1 AND user_id = $2`, groupID, targetUserID)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "member not found"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "member.removed",
		TargetType:  "user",
		TargetID:    targetUserID,
		IPAddress:   c.IP(),
	})
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		e.SyncUserReposForGroup(ctx, groupID, targetUserID)
	}()
	return c.JSON(fiber.Map{"ok": true})
}

func seedWorkGroupStarterPack(ctx context.Context, tx pgx.Tx, groupID, uid, pack string) {
	type docSeed struct {
		title string
		icon  string
		body  string
	}
	type taskSeed struct {
		title    string
		desc     string
		priority string
		tags     string
	}

	var docs []docSeed
	var tasks []taskSeed

	switch pack {
	case "engineering":
		docs = []docSeed{
			{"Sprint Board & Rituals", "rocket", "Define weekly sprint milestones and link Git PRs via #CODE-N in commit titles."},
			{"Bug Triage & Postmortem Template", "bug", "Steps to reproduce, severity, affected service/commit SHA, and follow-up action items."},
		}
		tasks = []taskSeed{
			{"Connect Gitea repository & webhook feed", "Link primary codebase in Git Hub and configure #dev-git channel.", "high", `["onboarding","git"]`},
			{"Review branch protection & role permissions", "Verify Maintainer vs Developer rights in Roles & Members.", "medium", `["security","rbac"]`},
		}
	case "creative":
		docs = []docSeed{
			{"Video Shoot & Delivery Checklist", "film", "Pre-production shot list, proxy upload to Media Hub, v1 cut review, and client guest link sign-off."},
			{"Brand Assets & Export Specs", "palette", "Standard aspect ratios, LUT profiles, and .zip handoff checklist."},
		}
		tasks = []taskSeed{
			{"Upload first campaign cut v1", "Test Media Hub streaming and frame/timestamp pins.", "high", `["video","review"]`},
			{"Share client review portal link", "Generate expiring client review URL with pin feedback enabled.", "medium", `["client","portal"]`},
		}
	default:
		return
	}

	for idx, d := range docs {
		docJSON, _ := json.Marshal(map[string]any{
			"type": "doc",
			"content": []map[string]any{
				{"type": "heading", "attrs": map[string]any{"level": 2}, "content": []map[string]any{{"type": "text", "text": d.title}}},
				{"type": "paragraph", "content": []map[string]any{{"type": "text", "text": d.body}}},
			},
		})
		_, _ = tx.Exec(ctx, `
			INSERT INTO pages (work_group_id, title, icon, position, content_json, created_by, updated_by)
			VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6)
		`, groupID, d.title, d.icon, idx+1, docJSON, uid)
	}

	for idx, t := range tasks {
		if code, err := nextGroupTaskCode(ctx, tx, groupID); err == nil {
			_, _ = tx.Exec(ctx, `
				INSERT INTO tasks (work_group_id, code, title, description, status, priority, position, tags, created_by)
				VALUES ($1, $2, $3, $4, 'todo', $5, $6, $7::jsonb, $8)
			`, groupID, code, t.title, t.desc, t.priority, idx, t.tags, uid)
		}
	}
}
