package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

// PageDTO describes a Notion-style page or sheet inside a Work Group, including placement & edit-rights metadata.
type PageDTO struct {
	ID                  string          `json:"id"`
	WorkGroupID         string          `json:"work_group_id"`
	ParentID            *string         `json:"parent_id"`
	Title               string          `json:"title"`
	Icon                string          `json:"icon"`
	DocType             string          `json:"doc_type"`
	ContentJSON         json.RawMessage `json:"content_json,omitempty"`
	Position            int             `json:"position"`
	CreatedBy           *string         `json:"created_by,omitempty"`
	AuthorUsername      string          `json:"author_username"`
	AuthorName          string          `json:"author_name"`
	AccessScope         string          `json:"access_scope"`
	MinRolePosition     int             `json:"min_role_position"`
	AllowedRoleIDs      []string        `json:"allowed_role_ids"`
	EditScope           string          `json:"edit_scope"`
	EditMinRolePosition int             `json:"edit_min_role_position"`
	EditRoleIDs         []string        `json:"edit_role_ids"`
	CanEdit             bool            `json:"can_edit"`
	IsAuthor            bool            `json:"is_author"`
	UpdatedAt           time.Time       `json:"updated_at"`
	DeletedAt           *time.Time      `json:"deleted_at,omitempty"`
}

// PageVersionDTO describes a historical snapshot of a document or spreadsheet.
type PageVersionDTO struct {
	ID          string          `json:"id"`
	PageID      string          `json:"page_id"`
	Title       string          `json:"title"`
	Icon        string          `json:"icon"`
	DocType     string          `json:"doc_type"`
	ContentJSON json.RawMessage `json:"content_json,omitempty"`
	SavedBy     *string         `json:"saved_by,omitempty"`
	SavedByName string          `json:"saved_by_name"`
	Reason      string          `json:"reason"`
	CreatedAt   time.Time       `json:"created_at"`
}

func (e *Env) lookupUserDisplayName(ctx context.Context, uid string) string {
	if uid == "" {
		return "Unknown"
	}
	var displayName, username string
	if err := e.Pool.QueryRow(ctx, `SELECT COALESCE(display_name, ''), COALESCE(username, '') FROM users WHERE id = $1`, uid).Scan(&displayName, &username); err == nil {
		if strings.TrimSpace(displayName) != "" {
			return strings.TrimSpace(displayName)
		}
		if strings.TrimSpace(username) != "" {
			return strings.TrimSpace(username)
		}
	}
	return "Teammate"
}

func (e *Env) savePageVersionSnapshot(ctx context.Context, p *PageDTO, uid, editorName, reason string) {
	if p == nil || p.ID == "" {
		return
	}
	if reason == "" {
		reason = "manual"
	}
	if reason == "auto" {
		var recent bool
		_ = e.Pool.QueryRow(ctx, `
			SELECT EXISTS(
				SELECT 1 FROM page_versions
				WHERE page_id = $1 AND created_at > NOW() - INTERVAL '3 minutes'
			)
		`, p.ID).Scan(&recent)
		if recent {
			return
		}
	}
	content := p.ContentJSON
	if len(content) == 0 {
		content = json.RawMessage(`{}`)
	}
	var savedBy any
	if uid != "" {
		savedBy = uid
	}
	_, err := e.Pool.Exec(ctx, `
		INSERT INTO page_versions (page_id, work_group_id, title, icon, doc_type, content_json, saved_by, saved_by_name, reason)
		VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
	`, p.ID, p.WorkGroupID, p.Title, p.Icon, p.DocType, []byte(content), savedBy, editorName, reason)
	if err != nil {
		return
	}
	// Keep storage lean: retain latest 40 snapshots per page.
	_, _ = e.Pool.Exec(ctx, `
		DELETE FROM page_versions
		WHERE page_id = $1 AND id NOT IN (
			SELECT id FROM page_versions
			WHERE page_id = $1
			ORDER BY created_at DESC
			LIMIT 40
		)
	`, p.ID)
}

type pageAuthMeta struct {
	CreatedBy           *string
	AccessScope         string
	MinRolePosition     int
	AllowedRoleIDs      []string
	EditScope           string
	EditMinRolePosition int
	EditRoleIDs         []string
}

func parseRoleUUIDSlice(raw []byte) []string {
	if len(raw) == 0 {
		return []string{}
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err != nil || out == nil {
		return []string{}
	}
	return out
}

func cleanUUIDSlice(in []string) ([]string, bool) {
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, raw := range in {
		id := strings.TrimSpace(raw)
		if id == "" {
			continue
		}
		if _, err := uuid.Parse(id); err != nil {
			return nil, false
		}
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out, true
}

func validatePageAccessInput(
	accessScope string,
	minRolePos int,
	allowedRoleIDs []string,
	editScope string,
	editMinRolePos int,
	editRoleIDs []string,
) (pageAuthMeta, error) {
	scope := strings.TrimSpace(accessScope)
	if scope == "" {
		scope = "group"
	}
	if scope != "group" && scope != "role_level" && scope != "author_only" {
		return pageAuthMeta{}, fiber.NewError(http.StatusBadRequest, "access_scope must be group, role_level, or author_only")
	}

	eScope := strings.TrimSpace(editScope)
	if eScope == "" {
		eScope = "group"
	}
	if eScope != "group" && eScope != "roles" && eScope != "author_only" {
		return pageAuthMeta{}, fiber.NewError(http.StatusBadRequest, "edit_scope must be group, roles, or author_only")
	}

	if minRolePos < 0 {
		minRolePos = 0
	}
	if editMinRolePos < 0 {
		editMinRolePos = 0
	}

	cleanAllowed, ok := cleanUUIDSlice(allowedRoleIDs)
	if !ok {
		return pageAuthMeta{}, fiber.NewError(http.StatusBadRequest, "allowed_role_ids must contain valid role UUIDs")
	}
	cleanEditRoles, ok := cleanUUIDSlice(editRoleIDs)
	if !ok {
		return pageAuthMeta{}, fiber.NewError(http.StatusBadRequest, "edit_role_ids must contain valid role UUIDs")
	}

	if scope != "role_level" {
		minRolePos = 0
		cleanAllowed = []string{}
	}
	if eScope != "roles" {
		editMinRolePos = 0
		cleanEditRoles = []string{}
	}
	if scope == "author_only" && eScope == "group" {
		eScope = "author_only"
	}

	return pageAuthMeta{
		AccessScope:         scope,
		MinRolePosition:     minRolePos,
		AllowedRoleIDs:      cleanAllowed,
		EditScope:           eScope,
		EditMinRolePosition: editMinRolePos,
		EditRoleIDs:         cleanEditRoles,
	}, nil
}

func matchesRoleConstraint(access *rbac.GroupAccess, minPos int, allowedIDs []string) bool {
	if minPos > 0 && access.RolePosition < minPos {
		return false
	}
	if len(allowedIDs) > 0 {
		for _, rid := range allowedIDs {
			if rid == access.RoleID {
				return true
			}
		}
		return false
	}
	return true
}

func canViewPage(access *rbac.GroupAccess, uid string, isOwner bool, meta pageAuthMeta) bool {
	if access == nil {
		return false
	}
	isCreator := meta.CreatedBy != nil && *meta.CreatedBy == uid
	if isCreator || isOwner {
		return true
	}
	if !rbac.Has(access.Permissions, rbac.PermViewGroup, isOwner) ||
		!rbac.Has(access.Permissions, rbac.PermViewDocs, isOwner) {
		return false
	}

	switch meta.AccessScope {
	case "author_only":
		return false
	case "role_level":
		if rbac.Has(access.Permissions, rbac.PermAdministrator, isOwner) {
			return true
		}
		return matchesRoleConstraint(access, meta.MinRolePosition, meta.AllowedRoleIDs)
	default:
		return true
	}
}

func canEditPage(access *rbac.GroupAccess, uid string, isOwner bool, meta pageAuthMeta) bool {
	if access == nil {
		return false
	}
	if isOwner {
		return true
	}
	isCreator := meta.CreatedBy != nil && *meta.CreatedBy == uid
	if isCreator && rbac.Has(access.Permissions, rbac.PermEditDocs, isOwner) {
		return true
	}
	if !canViewPage(access, uid, isOwner, meta) {
		return false
	}
	if !rbac.Has(access.Permissions, rbac.PermEditDocs, isOwner) {
		return false
	}

	switch meta.EditScope {
	case "author_only":
		return isCreator
	case "roles":
		if rbac.Has(access.Permissions, rbac.PermAdministrator, isOwner) {
			return true
		}
		return matchesRoleConstraint(access, meta.EditMinRolePosition, meta.EditRoleIDs)
	default:
		return true
	}
}

func canConfigurePageAccess(access *rbac.GroupAccess, uid string, isOwner bool, meta pageAuthMeta) bool {
	if isOwner || (meta.CreatedBy != nil && *meta.CreatedBy == uid) {
		return true
	}
	return access != nil && rbac.Has(access.Permissions, rbac.PermAdministrator, isOwner)
}

func metaFromPageDTO(p *PageDTO) pageAuthMeta {
	return pageAuthMeta{
		CreatedBy:           p.CreatedBy,
		AccessScope:         p.AccessScope,
		MinRolePosition:     p.MinRolePosition,
		AllowedRoleIDs:      p.AllowedRoleIDs,
		EditScope:           p.EditScope,
		EditMinRolePosition: p.EditMinRolePosition,
		EditRoleIDs:         p.EditRoleIDs,
	}
}

func finalizePagePermissions(p *PageDTO, access *rbac.GroupAccess, uid string, isOwner bool) {
	meta := metaFromPageDTO(p)
	p.IsAuthor = meta.CreatedBy != nil && *meta.CreatedBy == uid
	p.CanEdit = canEditPage(access, uid, isOwner, meta)
	if p.AllowedRoleIDs == nil {
		p.AllowedRoleIDs = []string{}
	}
	if p.EditRoleIDs == nil {
		p.EditRoleIDs = []string{}
	}
}

const pageSelectColumns = `
	p.id, p.work_group_id, p.parent_id, p.title, p.icon, p.doc_type,
	p.position, p.created_by, COALESCE(u.username, ''), COALESCE(u.display_name, ''),
	p.access_scope, p.min_role_position, p.allowed_role_ids,
	p.edit_scope, p.edit_min_role_position, p.edit_role_ids,
	p.updated_at
`

// ListPages lists all non-deleted pages visible to the current user inside a Work Group.
func (e *Env) ListPages(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermViewDocs, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT `+pageSelectColumns+`
		FROM pages p
		LEFT JOIN users u ON u.id = p.created_by
		WHERE p.work_group_id = $1 AND p.deleted_at IS NULL
		ORDER BY p.position ASC, p.updated_at DESC
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list pages"})
	}
	defer rows.Close()

	pages := []PageDTO{}
	for rows.Next() {
		var p PageDTO
		var allowedRaw, editRolesRaw []byte
		if err := rows.Scan(
			&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType,
			&p.Position, &p.CreatedBy, &p.AuthorUsername, &p.AuthorName,
			&p.AccessScope, &p.MinRolePosition, &allowedRaw,
			&p.EditScope, &p.EditMinRolePosition, &editRolesRaw,
			&p.UpdatedAt,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		p.AllowedRoleIDs = parseRoleUUIDSlice(allowedRaw)
		p.EditRoleIDs = parseRoleUUIDSlice(editRolesRaw)
		if !canViewPage(access, uid, isOwner, metaFromPageDTO(&p)) {
			continue
		}
		finalizePagePermissions(&p, access, uid, isOwner)
		pages = append(pages, p)
	}
	return c.JSON(fiber.Map{"pages": pages})
}

// GetPage returns a single page including its TipTap / FortuneSheet content_json if viewable by the user.
func (e *Env) GetPage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermViewDocs, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}

	var p PageDTO
	var allowedRaw, editRolesRaw []byte
	err = e.Pool.QueryRow(c.Context(), `
		SELECT `+pageSelectColumns+`, p.content_json
		FROM pages p
		LEFT JOIN users u ON u.id = p.created_by
		WHERE p.id = $1 AND p.work_group_id = $2 AND p.deleted_at IS NULL
	`, pageID, groupID).Scan(
		&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType,
		&p.Position, &p.CreatedBy, &p.AuthorUsername, &p.AuthorName,
		&p.AccessScope, &p.MinRolePosition, &allowedRaw,
		&p.EditScope, &p.EditMinRolePosition, &editRolesRaw,
		&p.UpdatedAt, &p.ContentJSON,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "page not found"})
	}
	p.AllowedRoleIDs = parseRoleUUIDSlice(allowedRaw)
	p.EditRoleIDs = parseRoleUUIDSlice(editRolesRaw)
	if !canViewPage(access, uid, isOwner, metaFromPageDTO(&p)) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "this page is restricted"})
	}
	finalizePagePermissions(&p, access, uid, isOwner)
	return c.JSON(fiber.Map{"page": p})
}

// resolvePageViewAccess verifies whether a user may view a page (used by real-time WebSocket presence).
func (e *Env) resolvePageViewAccess(ctx context.Context, pageID, uid string, isOwner bool) bool {
	var groupID string
	var createdBy *string
	var accessScope, editScope string
	var minRolePos, editMinRolePos int
	var allowedRaw, editRolesRaw []byte
	err := e.Pool.QueryRow(ctx, `
		SELECT work_group_id::text, created_by::text, access_scope, min_role_position, allowed_role_ids,
		       edit_scope, edit_min_role_position, edit_role_ids
		FROM pages
		WHERE id = $1 AND deleted_at IS NULL
	`, pageID).Scan(
		&groupID, &createdBy, &accessScope, &minRolePos, &allowedRaw,
		&editScope, &editMinRolePos, &editRolesRaw,
	)
	if err != nil {
		return false
	}
	access, err := rbac.ResolveGroupAccess(ctx, e.Pool, groupID, uid, isOwner)
	if err != nil || !rbac.Has(access.Permissions, rbac.PermViewDocs, isOwner) {
		return false
	}
	meta := pageAuthMeta{
		CreatedBy:           createdBy,
		AccessScope:         accessScope,
		MinRolePosition:     minRolePos,
		AllowedRoleIDs:      parseRoleUUIDSlice(allowedRaw),
		EditScope:           editScope,
		EditMinRolePosition: editMinRolePos,
		EditRoleIDs:         parseRoleUUIDSlice(editRolesRaw),
	}
	return canViewPage(access, uid, isOwner, meta)
}

// CreatePage creates a new Notion-style doc or spreadsheet with explicit placement, visibility, and edit rights.
func (e *Env) CreatePage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermEditDocs, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}

	var body struct {
		ParentID            *string         `json:"parent_id"`
		Title               string          `json:"title"`
		Icon                string          `json:"icon"`
		DocType             string          `json:"doc_type"`
		ContentJSON         json.RawMessage `json:"content_json"`
		AccessScope         string          `json:"access_scope"`
		MinRolePosition     int             `json:"min_role_position"`
		AllowedRoleIDs      []string        `json:"allowed_role_ids"`
		EditScope           string          `json:"edit_scope"`
		EditMinRolePosition int             `json:"edit_min_role_position"`
		EditRoleIDs         []string        `json:"edit_role_ids"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = "Untitled"
	}
	docType := body.DocType
	if docType == "" {
		docType = "doc"
	}
	if docType != "doc" && docType != "sheet" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "doc_type must be doc or sheet"})
	}
	icon := strings.TrimSpace(body.Icon)
	if icon == "" {
		if docType == "sheet" {
			icon = "sheet"
		} else {
			icon = "doc"
		}
	}
	content := body.ContentJSON
	if len(content) == 0 {
		if docType == "sheet" {
			content = json.RawMessage(`{"sheets":[{"name":"Sheet1","celldata":[]}]}`)
		} else {
			content = json.RawMessage(`{"type":"doc","content":[{"type":"paragraph"}]}`)
		}
	}

	validatedMeta, valErr := validatePageAccessInput(
		body.AccessScope, body.MinRolePosition, body.AllowedRoleIDs,
		body.EditScope, body.EditMinRolePosition, body.EditRoleIDs,
	)
	if valErr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": valErr.Error()})
	}

	allowedJSON, _ := json.Marshal(validatedMeta.AllowedRoleIDs)
	editRolesJSON, _ := json.Marshal(validatedMeta.EditRoleIDs)

	var insertedID string
	err = e.Pool.QueryRow(c.Context(), `
		INSERT INTO pages (
			work_group_id, parent_id, title, icon, doc_type, content_json,
			access_scope, min_role_position, allowed_role_ids,
			edit_scope, edit_min_role_position, edit_role_ids,
			created_by, updated_by
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12::jsonb, $13, $13)
		RETURNING id
	`, groupID, body.ParentID, title, icon, docType, content,
		validatedMeta.AccessScope, validatedMeta.MinRolePosition, allowedJSON,
		validatedMeta.EditScope, validatedMeta.EditMinRolePosition, editRolesJSON, uid).Scan(&insertedID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create page"})
	}

	var p PageDTO
	var allowedRaw, editRolesRaw []byte
	err = e.Pool.QueryRow(c.Context(), `
		SELECT `+pageSelectColumns+`, p.content_json
		FROM pages p
		LEFT JOIN users u ON u.id = p.created_by
		WHERE p.id = $1
	`, insertedID).Scan(
		&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType,
		&p.Position, &p.CreatedBy, &p.AuthorUsername, &p.AuthorName,
		&p.AccessScope, &p.MinRolePosition, &allowedRaw,
		&p.EditScope, &p.EditMinRolePosition, &editRolesRaw,
		&p.UpdatedAt, &p.ContentJSON,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to read created page"})
	}
	p.AllowedRoleIDs = parseRoleUUIDSlice(allowedRaw)
	p.EditRoleIDs = parseRoleUUIDSlice(editRolesRaw)
	finalizePagePermissions(&p, access, uid, isOwner)
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"page": p})
}

// UpdatePage updates page title, icon, parent placement, block content, and (for author/admin) visibility & edit rights.
func (e *Env) UpdatePage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}

	var existing PageDTO
	var existingAllowedRaw, existingEditRolesRaw []byte
	err = e.Pool.QueryRow(c.Context(), `
		SELECT p.id, p.doc_type, p.created_by, p.access_scope, p.min_role_position, p.allowed_role_ids,
		       p.edit_scope, p.edit_min_role_position, p.edit_role_ids, p.updated_at
		FROM pages p
		WHERE p.id = $1 AND p.work_group_id = $2 AND p.deleted_at IS NULL
	`, pageID, groupID).Scan(
		&existing.ID, &existing.DocType, &existing.CreatedBy, &existing.AccessScope, &existing.MinRolePosition,
		&existingAllowedRaw, &existing.EditScope, &existing.EditMinRolePosition, &existingEditRolesRaw,
		&existing.UpdatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "page not found"})
	}
	existing.AllowedRoleIDs = parseRoleUUIDSlice(existingAllowedRaw)
	existing.EditRoleIDs = parseRoleUUIDSlice(existingEditRolesRaw)
	existingMeta := metaFromPageDTO(&existing)

	if !canEditPage(access, uid, isOwner, existingMeta) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "this page is read-only for your role"})
	}

	var body struct {
		Title               *string         `json:"title"`
		Icon                *string         `json:"icon"`
		DocType             *string         `json:"doc_type"`
		ParentID            *string         `json:"parent_id"`
		ClearParent         bool            `json:"clear_parent"`
		ContentJSON         json.RawMessage `json:"content_json"`
		BaseUpdatedAt       *string         `json:"base_updated_at"`
		SaveReason          *string         `json:"save_reason"`
		AccessScope         *string         `json:"access_scope"`
		MinRolePosition     *int            `json:"min_role_position"`
		AllowedRoleIDs      []string        `json:"allowed_role_ids"`
		HasAllowedRoleIDs   bool            `json:"has_allowed_role_ids"`
		EditScope           *string         `json:"edit_scope"`
		EditMinRolePosition *int            `json:"edit_min_role_position"`
		EditRoleIDs         []string        `json:"edit_role_ids"`
		HasEditRoleIDs      bool            `json:"has_edit_role_ids"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}

	// Optimistic concurrency guard: reject silent overwrites if a newer version exists.
	if body.BaseUpdatedAt != nil && strings.TrimSpace(*body.BaseUpdatedAt) != "" {
		if baseTime, perr := time.Parse(time.RFC3339Nano, strings.TrimSpace(*body.BaseUpdatedAt)); perr == nil {
			if existing.UpdatedAt.After(baseTime.Add(500 * time.Millisecond)) {
				return c.Status(fiber.StatusConflict).JSON(fiber.Map{
					"error":             "This page was updated by another editor. Reload to see their changes or choose Overwrite.",
					"conflict":          true,
					"latest_updated_at": existing.UpdatedAt,
				})
			}
		}
	}

	touchesAccess := body.AccessScope != nil || body.MinRolePosition != nil ||
		body.HasAllowedRoleIDs || body.EditScope != nil ||
		body.EditMinRolePosition != nil || body.HasEditRoleIDs
	if touchesAccess && !canConfigurePageAccess(access, uid, isOwner, existingMeta) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only the page author or group admin can change access and edit rights"})
	}

	nextScope := existing.AccessScope
	if body.AccessScope != nil {
		nextScope = *body.AccessScope
	}
	nextMinPos := existing.MinRolePosition
	if body.MinRolePosition != nil {
		nextMinPos = *body.MinRolePosition
	}
	nextAllowed := existing.AllowedRoleIDs
	if body.HasAllowedRoleIDs || body.AllowedRoleIDs != nil {
		nextAllowed = body.AllowedRoleIDs
	}
	nextEditScope := existing.EditScope
	if body.EditScope != nil {
		nextEditScope = *body.EditScope
	}
	nextEditMinPos := existing.EditMinRolePosition
	if body.EditMinRolePosition != nil {
		nextEditMinPos = *body.EditMinRolePosition
	}
	nextEditRoles := existing.EditRoleIDs
	if body.HasEditRoleIDs || body.EditRoleIDs != nil {
		nextEditRoles = body.EditRoleIDs
	}

	validatedMeta, valErr := validatePageAccessInput(
		nextScope, nextMinPos, nextAllowed,
		nextEditScope, nextEditMinPos, nextEditRoles,
	)
	if valErr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": valErr.Error()})
	}

	var docTypePtr *string
	if body.DocType != nil {
		dt := strings.TrimSpace(*body.DocType)
		if dt != "doc" && dt != "sheet" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "doc_type must be doc or sheet"})
		}
		docTypePtr = &dt
	}

	var contentPtr *[]byte
	if len(body.ContentJSON) > 0 {
		b := []byte(body.ContentJSON)
		contentPtr = &b
	}

	allowedJSON, _ := json.Marshal(validatedMeta.AllowedRoleIDs)
	editRolesJSON, _ := json.Marshal(validatedMeta.EditRoleIDs)

	_, err = e.Pool.Exec(c.Context(), `
		UPDATE pages
		SET title                  = COALESCE($3, title),
		    icon                   = COALESCE($4, icon),
		    parent_id              = CASE WHEN $5 THEN NULL ELSE COALESCE($6, parent_id) END,
		    content_json           = COALESCE($7::jsonb, content_json),
		    access_scope           = $8,
		    min_role_position      = $9,
		    allowed_role_ids       = $10::jsonb,
		    edit_scope             = $11,
		    edit_min_role_position = $12,
		    edit_role_ids          = $13::jsonb,
		    doc_type               = COALESCE($14, doc_type),
		    updated_by             = $15,
		    updated_at             = NOW()
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, pageID, groupID, body.Title, body.Icon, body.ClearParent, body.ParentID, contentPtr,
		validatedMeta.AccessScope, validatedMeta.MinRolePosition, allowedJSON,
		validatedMeta.EditScope, validatedMeta.EditMinRolePosition, editRolesJSON, docTypePtr, uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to update page"})
	}

	var p PageDTO
	var allowedRaw, editRolesRaw []byte
	err = e.Pool.QueryRow(c.Context(), `
		SELECT `+pageSelectColumns+`, p.content_json
		FROM pages p
		LEFT JOIN users u ON u.id = p.created_by
		WHERE p.id = $1 AND p.work_group_id = $2 AND p.deleted_at IS NULL
	`, pageID, groupID).Scan(
		&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType,
		&p.Position, &p.CreatedBy, &p.AuthorUsername, &p.AuthorName,
		&p.AccessScope, &p.MinRolePosition, &allowedRaw,
		&p.EditScope, &p.EditMinRolePosition, &editRolesRaw,
		&p.UpdatedAt, &p.ContentJSON,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "page not found"})
	}
	p.AllowedRoleIDs = parseRoleUUIDSlice(allowedRaw)
	p.EditRoleIDs = parseRoleUUIDSlice(editRolesRaw)
	finalizePagePermissions(&p, access, uid, isOwner)

	touchesContent := body.Title != nil || body.Icon != nil || contentPtr != nil || docTypePtr != nil
	if touchesContent {
		editorName := e.lookupUserDisplayName(c.Context(), uid)
		reason := "manual"
		if docTypePtr != nil && *docTypePtr != existing.DocType {
			reason = "convert"
		} else if body.SaveReason != nil {
			r := strings.TrimSpace(*body.SaveReason)
			if r == "auto" || r == "manual" || r == "convert" {
				reason = r
			}
		}
		e.savePageVersionSnapshot(c.Context(), &p, uid, editorName, reason)
		if e.Hub != nil {
			e.Hub.BroadcastPageUpdated(p.ID, map[string]any{
				"page_id":     p.ID,
				"work_group_id": p.WorkGroupID,
				"title":       p.Title,
				"icon":        p.Icon,
				"doc_type":    p.DocType,
				"updated_at":  p.UpdatedAt,
				"editor_id":   uid,
				"editor_name": editorName,
				"reason":      reason,
			})
		}
	}

	return c.JSON(fiber.Map{"page": p})
}

// ListPageVersions returns historical snapshot metadata for a page (newest first).
func (e *Env) ListPageVersions(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermViewDocs, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}
	if !e.resolvePageViewAccess(c.Context(), pageID, uid, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "this page is restricted"})
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, page_id, title, icon, doc_type, saved_by, saved_by_name, reason, created_at
		FROM page_versions
		WHERE page_id = $1 AND work_group_id = $2
		ORDER BY created_at DESC
		LIMIT 40
	`, pageID, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to load version history"})
	}
	defer rows.Close()

	versions := []PageVersionDTO{}
	for rows.Next() {
		var v PageVersionDTO
		if err := rows.Scan(&v.ID, &v.PageID, &v.Title, &v.Icon, &v.DocType, &v.SavedBy, &v.SavedByName, &v.Reason, &v.CreatedAt); err != nil {
			continue
		}
		versions = append(versions, v)
	}
	return c.JSON(fiber.Map{"versions": versions})
}

// GetPageVersion returns a single version snapshot including its full content_json for preview.
func (e *Env) GetPageVersion(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	versionID := c.Params("versionId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermViewDocs, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}
	if !e.resolvePageViewAccess(c.Context(), pageID, uid, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "this page is restricted"})
	}

	var v PageVersionDTO
	err = e.Pool.QueryRow(c.Context(), `
		SELECT id, page_id, title, icon, doc_type, content_json, saved_by, saved_by_name, reason, created_at
		FROM page_versions
		WHERE id = $1 AND page_id = $2 AND work_group_id = $3
	`, versionID, pageID, groupID).Scan(
		&v.ID, &v.PageID, &v.Title, &v.Icon, &v.DocType, &v.ContentJSON, &v.SavedBy, &v.SavedByName, &v.Reason, &v.CreatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "version not found"})
	}
	return c.JSON(fiber.Map{"version": v})
}

// RestorePageVersion rolls a page back to a selected snapshot and records a "restore" version entry.
func (e *Env) RestorePageVersion(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	versionID := c.Params("versionId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}

	var existing PageDTO
	var existingAllowedRaw, existingEditRolesRaw []byte
	err = e.Pool.QueryRow(c.Context(), `
		SELECT p.id, p.created_by, p.access_scope, p.min_role_position, p.allowed_role_ids,
		       p.edit_scope, p.edit_min_role_position, p.edit_role_ids
		FROM pages p
		WHERE p.id = $1 AND p.work_group_id = $2 AND p.deleted_at IS NULL
	`, pageID, groupID).Scan(
		&existing.ID, &existing.CreatedBy, &existing.AccessScope, &existing.MinRolePosition,
		&existingAllowedRaw, &existing.EditScope, &existing.EditMinRolePosition, &existingEditRolesRaw,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "page not found"})
	}
	existing.AllowedRoleIDs = parseRoleUUIDSlice(existingAllowedRaw)
	existing.EditRoleIDs = parseRoleUUIDSlice(existingEditRolesRaw)
	if !canEditPage(access, uid, isOwner, metaFromPageDTO(&existing)) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "this page is read-only for your role"})
	}

	var snap PageVersionDTO
	err = e.Pool.QueryRow(c.Context(), `
		SELECT id, page_id, title, icon, doc_type, content_json
		FROM page_versions
		WHERE id = $1 AND page_id = $2 AND work_group_id = $3
	`, versionID, pageID, groupID).Scan(&snap.ID, &snap.PageID, &snap.Title, &snap.Icon, &snap.DocType, &snap.ContentJSON)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "version not found"})
	}

	_, err = e.Pool.Exec(c.Context(), `
		UPDATE pages
		SET title = $3, icon = $4, doc_type = $5, content_json = $6::jsonb, updated_by = $7, updated_at = NOW()
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, pageID, groupID, snap.Title, snap.Icon, snap.DocType, []byte(snap.ContentJSON), uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to restore version"})
	}

	var p PageDTO
	var allowedRaw, editRolesRaw []byte
	err = e.Pool.QueryRow(c.Context(), `
		SELECT `+pageSelectColumns+`, p.content_json
		FROM pages p
		LEFT JOIN users u ON u.id = p.created_by
		WHERE p.id = $1 AND p.work_group_id = $2 AND p.deleted_at IS NULL
	`, pageID, groupID).Scan(
		&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType,
		&p.Position, &p.CreatedBy, &p.AuthorUsername, &p.AuthorName,
		&p.AccessScope, &p.MinRolePosition, &allowedRaw,
		&p.EditScope, &p.EditMinRolePosition, &editRolesRaw,
		&p.UpdatedAt, &p.ContentJSON,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "page not found"})
	}
	p.AllowedRoleIDs = parseRoleUUIDSlice(allowedRaw)
	p.EditRoleIDs = parseRoleUUIDSlice(editRolesRaw)
	finalizePagePermissions(&p, access, uid, isOwner)

	editorName := e.lookupUserDisplayName(c.Context(), uid)
	e.savePageVersionSnapshot(c.Context(), &p, uid, editorName, "restore")
	if e.Hub != nil {
		e.Hub.BroadcastPageUpdated(p.ID, map[string]any{
			"page_id":       p.ID,
			"work_group_id": p.WorkGroupID,
			"title":         p.Title,
			"icon":          p.Icon,
			"doc_type":      p.DocType,
			"updated_at":    p.UpdatedAt,
			"editor_id":     uid,
			"editor_name":   editorName,
			"reason":        "restore",
		})
	}
	return c.JSON(fiber.Map{"page": p})
}

// DeletePage soft-deletes a page into the 30-day Trash Bin.
func (e *Env) DeletePage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}

	var existing PageDTO
	var allowedRaw, editRolesRaw []byte
	err = e.Pool.QueryRow(c.Context(), `
		SELECT p.id, p.created_by, p.access_scope, p.min_role_position, p.allowed_role_ids,
		       p.edit_scope, p.edit_min_role_position, p.edit_role_ids
		FROM pages p
		WHERE p.id = $1 AND p.work_group_id = $2 AND p.deleted_at IS NULL
	`, pageID, groupID).Scan(
		&existing.ID, &existing.CreatedBy, &existing.AccessScope, &existing.MinRolePosition,
		&allowedRaw, &existing.EditScope, &existing.EditMinRolePosition, &editRolesRaw,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "page not found"})
	}
	existing.AllowedRoleIDs = parseRoleUUIDSlice(allowedRaw)
	existing.EditRoleIDs = parseRoleUUIDSlice(editRolesRaw)
	if !canEditPage(access, uid, isOwner, metaFromPageDTO(&existing)) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions to delete this page"})
	}

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE pages SET deleted_at = NOW(), updated_by = $3
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, pageID, groupID, uid)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "page not found"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "page.trashed",
		TargetType:  "page",
		TargetID:    pageID,
		IPAddress:   c.IP(),
	})
	return c.JSON(fiber.Map{"trashed": true})
}

// ListTrashPages returns soft-deleted pages visible to the current user within the 30-day Trash Bin.
func (e *Env) ListTrashPages(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermViewDocs, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT `+pageSelectColumns+`, p.deleted_at
		FROM pages p
		LEFT JOIN users u ON u.id = p.created_by
		WHERE p.work_group_id = $1 AND p.deleted_at IS NOT NULL
		ORDER BY p.deleted_at DESC
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list trash"})
	}
	defer rows.Close()

	pages := []PageDTO{}
	for rows.Next() {
		var p PageDTO
		var allowedRaw, editRolesRaw []byte
		if err := rows.Scan(
			&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType,
			&p.Position, &p.CreatedBy, &p.AuthorUsername, &p.AuthorName,
			&p.AccessScope, &p.MinRolePosition, &allowedRaw,
			&p.EditScope, &p.EditMinRolePosition, &editRolesRaw,
			&p.UpdatedAt, &p.DeletedAt,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		p.AllowedRoleIDs = parseRoleUUIDSlice(allowedRaw)
		p.EditRoleIDs = parseRoleUUIDSlice(editRolesRaw)
		if !canViewPage(access, uid, isOwner, metaFromPageDTO(&p)) {
			continue
		}
		finalizePagePermissions(&p, access, uid, isOwner)
		pages = append(pages, p)
	}
	return c.JSON(fiber.Map{"pages": pages})
}

// RestorePage recovers a soft-deleted page from the Trash Bin.
func (e *Env) RestorePage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}

	var existing PageDTO
	var allowedRaw, editRolesRaw []byte
	err = e.Pool.QueryRow(c.Context(), `
		SELECT p.id, p.created_by, p.access_scope, p.min_role_position, p.allowed_role_ids,
		       p.edit_scope, p.edit_min_role_position, p.edit_role_ids
		FROM pages p
		WHERE p.id = $1 AND p.work_group_id = $2 AND p.deleted_at IS NOT NULL
	`, pageID, groupID).Scan(
		&existing.ID, &existing.CreatedBy, &existing.AccessScope, &existing.MinRolePosition,
		&allowedRaw, &existing.EditScope, &existing.EditMinRolePosition, &editRolesRaw,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "trashed page not found"})
	}
	existing.AllowedRoleIDs = parseRoleUUIDSlice(allowedRaw)
	existing.EditRoleIDs = parseRoleUUIDSlice(editRolesRaw)
	if !canEditPage(access, uid, isOwner, metaFromPageDTO(&existing)) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions to restore this page"})
	}

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE pages SET deleted_at = NULL, updated_by = $3, updated_at = NOW()
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NOT NULL
	`, pageID, groupID, uid)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "trashed page not found"})
	}
	return c.JSON(fiber.Map{"restored": true})
}
