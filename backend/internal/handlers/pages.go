package handlers

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

// PageDTO describes a Notion-style page or sheet inside a Work Group.
type PageDTO struct {
	ID          string          `json:"id"`
	WorkGroupID string          `json:"work_group_id"`
	ParentID    *string         `json:"parent_id"`
	Title       string          `json:"title"`
	Icon        string          `json:"icon"`
	DocType     string          `json:"doc_type"`
	ContentJSON json.RawMessage `json:"content_json,omitempty"`
	Position    int             `json:"position"`
	UpdatedAt   time.Time       `json:"updated_at"`
	DeletedAt   *time.Time      `json:"deleted_at,omitempty"`
}

// ListPages lists all non-deleted pages inside a Work Group (without heavy body JSON for fast sidebar load).
func (e *Env) ListPages(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewDocs); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, work_group_id, parent_id, title, icon, doc_type, position, updated_at
		FROM pages
		WHERE work_group_id = $1 AND deleted_at IS NULL
		ORDER BY position ASC, updated_at DESC
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list pages"})
	}
	defer rows.Close()

	pages := []PageDTO{}
	for rows.Next() {
		var p PageDTO
		if err := rows.Scan(&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType, &p.Position, &p.UpdatedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		pages = append(pages, p)
	}
	return c.JSON(fiber.Map{"pages": pages})
}

// GetPage returns a single page including its TipTap / FortuneSheet content_json.
func (e *Env) GetPage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewDocs); err != nil {
		return handleRBACErr(c, err)
	}

	var p PageDTO
	err := e.Pool.QueryRow(c.Context(), `
		SELECT id, work_group_id, parent_id, title, icon, doc_type, content_json, position, updated_at
		FROM pages
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, pageID, groupID).Scan(&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType, &p.ContentJSON, &p.Position, &p.UpdatedAt)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "page not found"})
	}
	return c.JSON(fiber.Map{"page": p})
}

// CreatePage creates a new Notion-style doc (or sheet placeholder for Phase 2).
func (e *Env) CreatePage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermEditDocs); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		ParentID    *string         `json:"parent_id"`
		Title       string          `json:"title"`
		Icon        string          `json:"icon"`
		DocType     string          `json:"doc_type"`
		ContentJSON json.RawMessage `json:"content_json"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = "Untitled"
	}
	icon := strings.TrimSpace(body.Icon)
	if icon == "" {
		if body.DocType == "sheet" {
			icon = "sheet"
		} else {
			icon = "doc"
		}
	}
	docType := body.DocType
	if docType == "" {
		docType = "doc"
	}
	if docType != "doc" && docType != "sheet" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "doc_type must be doc or sheet"})
	}
	content := body.ContentJSON
	if len(content) == 0 {
		content = json.RawMessage(`{"type":"doc","content":[{"type":"paragraph"}]}`)
	}

	var p PageDTO
	err := e.Pool.QueryRow(c.Context(), `
		INSERT INTO pages (work_group_id, parent_id, title, icon, doc_type, content_json, created_by, updated_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
		RETURNING id, work_group_id, parent_id, title, icon, doc_type, content_json, position, updated_at
	`, groupID, body.ParentID, title, icon, docType, content, uid).Scan(
		&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType, &p.ContentJSON, &p.Position, &p.UpdatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create page"})
	}
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"page": p})
}

// UpdatePage updates page title, icon, parent, or block content.
func (e *Env) UpdatePage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermEditDocs); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Title       *string         `json:"title"`
		Icon        *string         `json:"icon"`
		ParentID    *string         `json:"parent_id"`
		ClearParent bool            `json:"clear_parent"`
		ContentJSON json.RawMessage `json:"content_json"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}

	var contentPtr *[]byte
	if len(body.ContentJSON) > 0 {
		b := []byte(body.ContentJSON)
		contentPtr = &b
	}

	var p PageDTO
	err := e.Pool.QueryRow(c.Context(), `
		UPDATE pages
		SET title        = COALESCE($3, title),
		    icon         = COALESCE($4, icon),
		    parent_id    = CASE WHEN $5 THEN NULL ELSE COALESCE($6, parent_id) END,
		    content_json = COALESCE($7::jsonb, content_json),
		    updated_by   = $8,
		    updated_at   = NOW()
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
		RETURNING id, work_group_id, parent_id, title, icon, doc_type, content_json, position, updated_at
	`, pageID, groupID, body.Title, body.Icon, body.ClearParent, body.ParentID, contentPtr, uid).Scan(
		&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType, &p.ContentJSON, &p.Position, &p.UpdatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "page not found"})
	}
	return c.JSON(fiber.Map{"page": p})
}

// DeletePage soft-deletes a page into the 30-day Trash Bin.
func (e *Env) DeletePage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermEditDocs); err != nil {
		return handleRBACErr(c, err)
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

// ListTrashPages returns soft-deleted pages recoverable within 30 days.
func (e *Env) ListTrashPages(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewDocs); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, work_group_id, parent_id, title, icon, doc_type, position, updated_at, deleted_at
		FROM pages
		WHERE work_group_id = $1 AND deleted_at IS NOT NULL
		ORDER BY deleted_at DESC
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list trash"})
	}
	defer rows.Close()

	pages := []PageDTO{}
	for rows.Next() {
		var p PageDTO
		if err := rows.Scan(&p.ID, &p.WorkGroupID, &p.ParentID, &p.Title, &p.Icon, &p.DocType, &p.Position, &p.UpdatedAt, &p.DeletedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		pages = append(pages, p)
	}
	return c.JSON(fiber.Map{"pages": pages})
}

// RestorePage recovers a soft-deleted page from the Trash Bin.
func (e *Env) RestorePage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	pageID := c.Params("pageId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermEditDocs); err != nil {
		return handleRBACErr(c, err)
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
