package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
	"github.com/nexus-collab/backend/internal/storage"
)

// AssetDTO represents a creative asset, video, document, or .zip archive in a Work Group.
type AssetDTO struct {
	ID                  string             `json:"id"`
	WorkGroupID         string             `json:"work_group_id"`
	TaskID              *string            `json:"task_id"`
	PageID              *string            `json:"page_id"`
	ChannelID           *string            `json:"channel_id"`
	ChannelName         string             `json:"channel_name,omitempty"`
	AccessScope         string             `json:"access_scope"`
	MinRolePosition     int                `json:"min_role_position"`
	AllowedRoleIDs      []string           `json:"allowed_role_ids"`
	EditMinRolePosition int                `json:"edit_min_role_position"`
	CanEdit             bool               `json:"can_edit"`
	VersionGroupID      string             `json:"version_group_id"`
	VersionNumber       int                `json:"version_number"`
	SourceType          string             `json:"source_type"`
	FileName            string             `json:"file_name"`
	MimeType            string             `json:"mime_type"`
	SizeBytes           int64              `json:"size_bytes"`
	PreviewURL          string             `json:"preview_url,omitempty"`
	DriveFileID         string             `json:"drive_file_id"`
	DriveWebURL         string             `json:"drive_web_url"`
	ApprovalStatus      string             `json:"approval_status"`
	ZipManifest         []storage.ZipEntry `json:"zip_manifest"`
	CreatedBy           *string            `json:"created_by"`
	AuthorUsername      string             `json:"author_username"`
	AnnotationCount     int                `json:"annotation_count"`
	CreatedAt           time.Time          `json:"created_at"`
	DeletedAt           *time.Time         `json:"deleted_at,omitempty"`
}

type assetAuthMeta struct {
	WorkGroupID         string
	ChannelID           *string
	AccessScope         string
	MinRolePosition     int
	AllowedRoleIDs      []string
	EditMinRolePosition int
	CreatedBy           *string
}

func normalizeAssetScope(scope string, channelID *string, minPos int, allowedRoles []string) (string, error) {
	s := strings.TrimSpace(scope)
	if s == "" {
		if channelID != nil && *channelID != "" {
			s = "channel"
		} else if minPos > 0 || len(allowedRoles) > 0 {
			s = "role_level"
		} else {
			s = "group"
		}
	}
	switch s {
	case "group", "channel", "role_level":
		return s, nil
	default:
		return "", errors.New("access_scope must be group, channel, or role_level")
	}
}

func (e *Env) validateAssetScopeInputs(ctx context.Context, groupID, uid string, isOwner bool, channelID *string, roleIDs []string) ([]string, error) {
	if channelID != nil && *channelID != "" {
		chAccess, err := e.resolveChannelAccess(ctx, *channelID, uid, isOwner)
		if err != nil {
			return nil, errors.New("channel not accessible or not found")
		}
		if chAccess.Kind != "dm" && (chAccess.WorkGroupID == nil || *chAccess.WorkGroupID != groupID) {
			return nil, errors.New("channel does not belong to this work group")
		}
	}
	cleanRoles := []string{}
	seen := map[string]bool{}
	for _, rid := range roleIDs {
		rid = strings.TrimSpace(rid)
		if rid == "" || seen[rid] {
			continue
		}
		var ok bool
		if err := e.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM roles WHERE id = $1 AND work_group_id = $2)`, rid, groupID).Scan(&ok); err != nil || !ok {
			return nil, errors.New("allowed role does not belong to this work group")
		}
		seen[rid] = true
		cleanRoles = append(cleanRoles, rid)
	}
	return cleanRoles, nil
}

func (e *Env) canAccessAsset(ctx context.Context, access *rbac.GroupAccess, uid string, isOwner bool, meta assetAuthMeta) bool {
	if access == nil {
		return false
	}
	isCreator := meta.CreatedBy != nil && *meta.CreatedBy == uid
	if !rbac.Has(access.Permissions, rbac.PermViewAssets, isOwner) && !isCreator {
		return false
	}
	if !rbac.Has(access.Permissions, rbac.PermViewGroup, isOwner) {
		return false
	}

	switch meta.AccessScope {
	case "channel":
		if meta.ChannelID == nil || *meta.ChannelID == "" {
			return true
		}
		var kind, vis string
		var wgID *string
		if err := e.Pool.QueryRow(ctx, `SELECT kind, visibility, work_group_id FROM channels WHERE id = $1`, *meta.ChannelID).Scan(&kind, &vis, &wgID); err != nil {
			return false
		}
		if kind == "dm" || vis == "private" {
			var isMem bool
			_ = e.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM channel_members WHERE channel_id = $1 AND user_id = $2)`, *meta.ChannelID, uid).Scan(&isMem)
			if isMem {
				// Optional additional role-level filter even inside channel if specified
				return checkAssetRoleThreshold(access, isOwner, isCreator, meta)
			}
			// DM uploads remain strictly private to DM participants; private channels also allow Org Owner.
			if kind != "dm" && isOwner {
				return true
			}
			return false
		}
		// Open channel in this group
		return checkAssetRoleThreshold(access, isOwner, isCreator, meta)
	case "role_level":
		return checkAssetRoleThreshold(access, isOwner, isCreator, meta)
	default:
		return checkAssetRoleThreshold(access, isOwner, isCreator, meta)
	}
}

func checkAssetRoleThreshold(access *rbac.GroupAccess, isOwner, isCreator bool, meta assetAuthMeta) bool {
	if isOwner || isCreator || rbac.Has(access.Permissions, rbac.PermAdministrator, isOwner) {
		return true
	}
	if meta.MinRolePosition > 0 && access.RolePosition < meta.MinRolePosition {
		return false
	}
	if len(meta.AllowedRoleIDs) > 0 {
		matched := false
		for _, rid := range meta.AllowedRoleIDs {
			if rid == access.RoleID {
				matched = true
				break
			}
		}
		if !matched {
			return false
		}
	}
	return true
}

func canEditAsset(access *rbac.GroupAccess, uid string, isOwner bool, meta assetAuthMeta) bool {
	if access == nil {
		return false
	}
	if isOwner || rbac.Has(access.Permissions, rbac.PermAdministrator, isOwner) {
		return true
	}
	isCreator := meta.CreatedBy != nil && *meta.CreatedBy == uid
	if isCreator && rbac.Has(access.Permissions, rbac.PermAttachFiles, false) {
		return true
	}
	if !rbac.Has(access.Permissions, rbac.PermEditAssets, false) {
		return false
	}
	return access.RolePosition >= meta.EditMinRolePosition
}

func (e *Env) authorizeExistingAsset(ctx context.Context, groupID, assetID, uid string, isOwner, requireEdit, includeDeleted bool) (*rbac.GroupAccess, *assetAuthMeta, error) {
	access, err := rbac.ResolveGroupAccess(ctx, e.Pool, groupID, uid, isOwner)
	if err != nil {
		return nil, nil, err
	}
	var meta assetAuthMeta
	var allowedRaw []byte
	delCond := "AND deleted_at IS NULL"
	if includeDeleted {
		delCond = ""
	}
	err = e.Pool.QueryRow(ctx, `
		SELECT work_group_id, channel_id, access_scope, min_role_position, allowed_role_ids, edit_min_role_position, created_by
		FROM assets
		WHERE id = $1 AND work_group_id = $2 `+delCond, assetID, groupID).Scan(
		&meta.WorkGroupID, &meta.ChannelID, &meta.AccessScope, &meta.MinRolePosition, &allowedRaw, &meta.EditMinRolePosition, &meta.CreatedBy,
	)
	if err != nil {
		return nil, nil, errors.New("asset not found")
	}
	_ = json.Unmarshal(allowedRaw, &meta.AllowedRoleIDs)
	if !e.canAccessAsset(ctx, access, uid, isOwner, meta) {
		return nil, nil, rbac.ErrForbidden
	}
	if requireEdit && !canEditAsset(access, uid, isOwner, meta) {
		return nil, nil, rbac.ErrForbidden
	}
	return access, &meta, nil
}

// AnnotationDTO represents a visual (x,y) image pin or video timestamp remark.
type AnnotationDTO struct {
	ID             string    `json:"id"`
	AssetID        string    `json:"asset_id"`
	AuthorID       *string   `json:"author_id"`
	AuthorUsername string    `json:"author_username"`
	Kind           string    `json:"kind"`
	XPercent       *float64  `json:"x_percent"`
	YPercent       *float64  `json:"y_percent"`
	TimestampMs    *int64    `json:"timestamp_ms"`
	Body           string    `json:"body"`
	Resolved       bool      `json:"resolved"`
	CreatedAt      time.Time `json:"created_at"`
}

var driveIDPatterns = []*regexp.Regexp{
	regexp.MustCompile(`drive\.google\.com/file/d/([a-zA-Z0-9_-]{10,})`),
	regexp.MustCompile(`docs\.google\.com/(?:document|spreadsheets|presentation)/d/([a-zA-Z0-9_-]{10,})`),
	regexp.MustCompile(`drive(?:\.usercontent)?\.google\.com/[^?]+\?(?:.*&)?id=([a-zA-Z0-9_-]{10,})`),
	regexp.MustCompile(`^[a-zA-Z0-9_-]{20,}$`),
}

// ExtractDriveFileID parses a Google Drive file ID from common share links or raw IDs.
func ExtractDriveFileID(input string) string {
	trimmed := strings.TrimSpace(input)
	for _, re := range driveIDPatterns {
		m := re.FindStringSubmatch(trimmed)
		if len(m) >= 2 {
			return m[1]
		}
		if len(m) == 1 && re.NumSubexp() == 0 {
			return m[0]
		}
	}
	return ""
}

func normalizeOptionalUUIDs(ptrs ...**string) {
	for _, p := range ptrs {
		if p != nil && *p != nil && strings.TrimSpace(**p) == "" {
			*p = nil
		}
	}
}

func (e *Env) verifyTaskAndPageInGroup(ctx context.Context, groupID string, taskID, pageID *string) error {
	if taskID != nil && *taskID != "" {
		var ok bool
		if err := e.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM tasks WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL)`, *taskID, groupID).Scan(&ok); err != nil || !ok {
			return errors.New("task does not belong to this work group")
		}
	}
	if pageID != nil && *pageID != "" {
		var ok bool
		if err := e.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pages WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL)`, *pageID, groupID).Scan(&ok); err != nil || !ok {
			return errors.New("page does not belong to this work group")
		}
	}
	return nil
}

// ListAssets returns creative files, videos, .zip archives, and Drive embeds accessible to the caller.
func (e *Env) ListAssets(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermViewAssets, isOwner) && !rbac.Has(access.Permissions, rbac.PermViewGroup, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}
	taskFilter := strings.TrimSpace(c.Query("task_id"))
	channelFilter := strings.TrimSpace(c.Query("channel_id"))

	rows, err := e.Pool.Query(c.Context(), `
		SELECT a.id, a.work_group_id, a.task_id, a.page_id, a.channel_id, COALESCE(ch.name, ''),
		       a.access_scope, a.min_role_position, a.allowed_role_ids, a.edit_min_role_position,
		       a.version_group_id, a.version_number,
		       a.source_type, a.file_name, a.mime_type, a.size_bytes, a.storage_key, a.drive_file_id, a.drive_web_url,
		       a.approval_status, a.zip_manifest, a.created_by, COALESCE(u.username, 'member'),
		       (SELECT COUNT(*) FROM media_annotations ma WHERE ma.asset_id = a.id) AS ann_count,
		       a.created_at
		FROM assets a
		LEFT JOIN users u ON u.id = a.created_by
		LEFT JOIN channels ch ON ch.id = a.channel_id
		WHERE a.work_group_id = $1 AND a.deleted_at IS NULL
		  AND ($2 = '' OR a.task_id::text = $2)
		  AND ($3 = '' OR a.channel_id::text = $3)
		ORDER BY a.created_at DESC
		LIMIT 200
	`, groupID, taskFilter, channelFilter)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list assets"})
	}
	defer rows.Close()

	assets := []AssetDTO{}
	for rows.Next() {
		var a AssetDTO
		var storageKey string
		var zipRaw, allowedRaw []byte
		if err := rows.Scan(
			&a.ID, &a.WorkGroupID, &a.TaskID, &a.PageID, &a.ChannelID, &a.ChannelName,
			&a.AccessScope, &a.MinRolePosition, &allowedRaw, &a.EditMinRolePosition,
			&a.VersionGroupID, &a.VersionNumber,
			&a.SourceType, &a.FileName, &a.MimeType, &a.SizeBytes, &storageKey, &a.DriveFileID, &a.DriveWebURL,
			&a.ApprovalStatus, &zipRaw, &a.CreatedBy, &a.AuthorUsername, &a.AnnotationCount, &a.CreatedAt,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		_ = json.Unmarshal(zipRaw, &a.ZipManifest)
		if a.ZipManifest == nil {
			a.ZipManifest = []storage.ZipEntry{}
		}
		_ = json.Unmarshal(allowedRaw, &a.AllowedRoleIDs)
		if a.AllowedRoleIDs == nil {
			a.AllowedRoleIDs = []string{}
		}

		meta := assetAuthMeta{
			WorkGroupID:         a.WorkGroupID,
			ChannelID:           a.ChannelID,
			AccessScope:         a.AccessScope,
			MinRolePosition:     a.MinRolePosition,
			AllowedRoleIDs:      a.AllowedRoleIDs,
			EditMinRolePosition: a.EditMinRolePosition,
			CreatedBy:           a.CreatedBy,
		}
		if !e.canAccessAsset(c.Context(), access, uid, isOwner, meta) {
			continue
		}
		a.CanEdit = canEditAsset(access, uid, isOwner, meta)

		// Generate short-lived gallery thumbnails for safe image/* uploads.
		if e.Store != nil && a.SourceType == "upload" && strings.HasPrefix(a.MimeType, "image/") && storage.IsSafeInlineMime(a.MimeType) {
			if url, err := e.Store.PresignGet(c.Context(), storageKey, a.FileName, a.MimeType, false, 15*time.Minute); err == nil {
				a.PreviewURL = url
			}
		}
		assets = append(assets, a)
	}
	return c.JSON(fiber.Map{"assets": assets})
}

// InitUpload registers a pending asset and returns either a single PUT URL or S3 Multipart UploadId.
func (e *Env) InitUpload(c *fiber.Ctx) error {
	if e.Store == nil {
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "object storage not configured"})
	}
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermAttachFiles); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		FileName            string   `json:"file_name"`
		MimeType            string   `json:"mime_type"`
		SizeBytes           int64    `json:"size_bytes"`
		TaskID              *string  `json:"task_id"`
		PageID              *string  `json:"page_id"`
		ChannelID           *string  `json:"channel_id"`
		AccessScope         string   `json:"access_scope"`
		MinRolePosition     int      `json:"min_role_position"`
		AllowedRoleIDs      []string `json:"allowed_role_ids"`
		EditMinRolePosition int      `json:"edit_min_role_position"`
		VersionGroupID      *string  `json:"version_group_id"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	normalizeOptionalUUIDs(&body.TaskID, &body.PageID, &body.ChannelID, &body.VersionGroupID)
	if err := e.verifyTaskAndPageInGroup(c.Context(), groupID, body.TaskID, body.PageID); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	cleanRoles, err := e.validateAssetScopeInputs(c.Context(), groupID, uid, isOwner, body.ChannelID, body.AllowedRoleIDs)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	scope, err := normalizeAssetScope(body.AccessScope, body.ChannelID, body.MinRolePosition, cleanRoles)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	if body.MinRolePosition < 0 {
		body.MinRolePosition = 0
	}
	if body.EditMinRolePosition < 0 {
		body.EditMinRolePosition = 0
	}
	rolesJSON, _ := json.Marshal(cleanRoles)

	fileName := filepath.Base(strings.TrimSpace(body.FileName))
	if fileName == "" || fileName == "." {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "file_name is required"})
	}
	if body.SizeBytes < 0 || body.SizeBytes > storage.MaxUploadSizeBytes {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "file size must be between 0 and 5 GiB"})
	}
	mimeType := strings.TrimSpace(body.MimeType)
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}

	assetID := uuid.NewString()
	versionGroupID := uuid.NewString()
	versionNumber := 1
	if body.VersionGroupID != nil && *body.VersionGroupID != "" {
		versionGroupID = *body.VersionGroupID
		var maxV int
		_ = e.Pool.QueryRow(c.Context(), `
			SELECT COALESCE(MAX(version_number), 0) FROM assets WHERE version_group_id = $1 AND work_group_id = $2
		`, versionGroupID, groupID).Scan(&maxV)
		versionNumber = maxV + 1
	}

	storageKey := fmt.Sprintf("groups/%s/%s/%s", groupID, assetID, fileName)

	_, err = e.Pool.Exec(c.Context(), `
		INSERT INTO assets (
			id, work_group_id, task_id, page_id, channel_id, access_scope, min_role_position, allowed_role_ids, edit_min_role_position,
			version_group_id, version_number, source_type, file_name, mime_type, size_bytes, storage_key, created_by
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, 'upload', $12, $13, $14, $15, $16)
	`, assetID, groupID, body.TaskID, body.PageID, body.ChannelID, scope, body.MinRolePosition, rolesJSON, body.EditMinRolePosition,
		versionGroupID, versionNumber, fileName, mimeType, body.SizeBytes, storageKey, uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to initialize asset"})
	}

	if body.SizeBytes <= storage.SinglePutThreshold {
		putURL, err := e.Store.PresignPut(c.Context(), storageKey, mimeType, 15*time.Minute)
		if err != nil {
			_, _ = e.Pool.Exec(c.Context(), `DELETE FROM assets WHERE id = $1`, assetID)
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "storage presign failed (is MinIO/R2 running?)"})
		}
		return c.Status(fiber.StatusCreated).JSON(fiber.Map{
			"asset_id":         assetID,
			"version_group_id": versionGroupID,
			"version_number":   versionNumber,
			"mode":             "single",
			"upload_url":       putURL,
		})
	}

	uploadID, err := e.Store.CreateMultipart(c.Context(), storageKey, mimeType)
	if err != nil {
		_, _ = e.Pool.Exec(c.Context(), `DELETE FROM assets WHERE id = $1`, assetID)
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "multipart init failed (is MinIO/R2 running?)"})
	}
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{
		"asset_id":         assetID,
		"version_group_id": versionGroupID,
		"version_number":   versionNumber,
		"mode":             "multipart",
		"upload_id":        uploadID,
		"part_size":        storage.MultipartChunkSize,
	})
}

// PresignMultipartPart issues a presigned chunk PUT URL for a multi-GB upload.
func (e *Env) PresignMultipartPart(c *fiber.Ctx) error {
	if e.Store == nil {
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "object storage not configured"})
	}
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermAttachFiles); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		UploadID   string `json:"upload_id"`
		PartNumber int32  `json:"part_number"`
	}
	if err := c.BodyParser(&body); err != nil || body.UploadID == "" || body.PartNumber < 1 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "upload_id and part_number >= 1 required"})
	}

	var storageKey string
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT storage_key FROM assets WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, assetID, groupID).Scan(&storageKey); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "asset not found"})
	}

	url, err := e.Store.PresignUploadPart(c.Context(), storageKey, body.UploadID, body.PartNumber, 15*time.Minute)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to presign upload part"})
	}
	return c.JSON(fiber.Map{"upload_url": url})
}

// AbortUpload cancels an in-progress multipart upload and cleans up the pending asset row.
func (e *Env) AbortUpload(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermAttachFiles); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		UploadID string `json:"upload_id"`
	}
	_ = c.BodyParser(&body)

	var storageKey string
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT storage_key FROM assets WHERE id = $1 AND work_group_id = $2
	`, assetID, groupID).Scan(&storageKey); err == nil && e.Store != nil && body.UploadID != "" {
		_ = e.Store.AbortMultipart(c.Context(), storageKey, body.UploadID)
	}
	_, _ = e.Pool.Exec(c.Context(), `DELETE FROM assets WHERE id = $1 AND work_group_id = $2`, assetID, groupID)
	return c.JSON(fiber.Map{"aborted": true})
}

// CompleteUpload finalizes multipart uploads, enforces magic-byte security checks, and extracts .zip tree manifests.
func (e *Env) CompleteUpload(c *fiber.Ctx) error {
	if e.Store == nil {
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "object storage not configured"})
	}
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermAttachFiles); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		UploadID string                  `json:"upload_id"`
		Parts    []storage.CompletedPart `json:"parts"`
	}
	_ = c.BodyParser(&body)

	var fileName, storageKey, declaredMime string
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT file_name, storage_key, mime_type
		FROM assets WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, assetID, groupID).Scan(&fileName, &storageKey, &declaredMime); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "asset not found"})
	}

	if body.UploadID != "" && len(body.Parts) > 0 {
		if err := e.Store.CompleteMultipart(c.Context(), storageKey, body.UploadID, body.Parts); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "failed to finalize multipart upload"})
		}
	}

	actualSize, detectedMime, err := e.Store.HeadAndSniff(c.Context(), storageKey, fileName)
	if err != nil {
		_, _ = e.Pool.Exec(c.Context(), `DELETE FROM assets WHERE id = $1`, assetID)
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	zipEntries := []storage.ZipEntry{}
	if detectedMime == "application/zip" || strings.EqualFold(filepath.Ext(fileName), ".zip") {
		if parsed, zerr := e.Store.InspectZipObject(c.Context(), storageKey, actualSize); zerr == nil {
			zipEntries = parsed
		} else {
			_ = e.Store.DeleteObject(c.Context(), storageKey)
			_, _ = e.Pool.Exec(c.Context(), `DELETE FROM assets WHERE id = $1`, assetID)
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": zerr.Error()})
		}
	}
	zipJSON, _ := json.Marshal(zipEntries)

	_, err = e.Pool.Exec(c.Context(), `
		UPDATE assets SET size_bytes = $2, mime_type = $3, zip_manifest = $4::jsonb
		WHERE id = $1
	`, assetID, actualSize, detectedMime, zipJSON)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to finalize asset metadata"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "asset.uploaded",
		TargetType:  "asset",
		TargetID:    assetID,
		Metadata:    map[string]any{"file_name": fileName, "mime_type": detectedMime, "size_bytes": actualSize},
		IPAddress:   c.IP(),
	})

	return c.JSON(fiber.Map{
		"asset_id":     assetID,
		"size_bytes":   actualSize,
		"mime_type":    detectedMime,
		"zip_manifest": zipEntries,
	})
}

// LinkGoogleDrive attaches a Google Drive file or video link directly to a Work Group/Task.
func (e *Env) LinkGoogleDrive(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermAttachFiles); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		URL                 string   `json:"url"`
		FileName            string   `json:"file_name"`
		MimeType            string   `json:"mime_type"`
		TaskID              *string  `json:"task_id"`
		ChannelID           *string  `json:"channel_id"`
		AccessScope         string   `json:"access_scope"`
		MinRolePosition     int      `json:"min_role_position"`
		AllowedRoleIDs      []string `json:"allowed_role_ids"`
		EditMinRolePosition int      `json:"edit_min_role_position"`
		VersionGroupID      *string  `json:"version_group_id"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	normalizeOptionalUUIDs(&body.TaskID, &body.ChannelID, &body.VersionGroupID)
	if err := e.verifyTaskAndPageInGroup(c.Context(), groupID, body.TaskID, nil); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	cleanRoles, err := e.validateAssetScopeInputs(c.Context(), groupID, uid, isOwner, body.ChannelID, body.AllowedRoleIDs)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	scope, err := normalizeAssetScope(body.AccessScope, body.ChannelID, body.MinRolePosition, cleanRoles)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	rolesJSON, _ := json.Marshal(cleanRoles)

	driveID := ExtractDriveFileID(body.URL)
	if driveID == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "valid Google Drive link or file ID is required"})
	}
	fileName := strings.TrimSpace(body.FileName)
	if fileName == "" {
		fileName = "Google Drive Media (" + driveID[:8] + ")"
	}
	mimeType := strings.TrimSpace(body.MimeType)
	if mimeType == "" {
		mimeType = "video/mp4"
	}

	versionGroupID := uuid.NewString()
	versionNumber := 1
	if body.VersionGroupID != nil && *body.VersionGroupID != "" {
		versionGroupID = *body.VersionGroupID
		var maxV int
		_ = e.Pool.QueryRow(c.Context(), `
			SELECT COALESCE(MAX(version_number), 0) FROM assets WHERE version_group_id = $1 AND work_group_id = $2
		`, versionGroupID, groupID).Scan(&maxV)
		versionNumber = maxV + 1
	}

	webURL := fmt.Sprintf("https://drive.google.com/file/d/%s/view", driveID)
	var assetID string
	err = e.Pool.QueryRow(c.Context(), `
		INSERT INTO assets (
			work_group_id, task_id, channel_id, access_scope, min_role_position, allowed_role_ids, edit_min_role_position,
			version_group_id, version_number, source_type, file_name, mime_type, drive_file_id, drive_web_url, created_by
		)
		VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, 'gdrive', $10, $11, $12, $13, $14)
		RETURNING id
	`, groupID, body.TaskID, body.ChannelID, scope, body.MinRolePosition, rolesJSON, body.EditMinRolePosition,
		versionGroupID, versionNumber, fileName, mimeType, driveID, webURL, uid).Scan(&assetID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to save Drive link"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "asset.gdrive_linked",
		TargetType:  "asset",
		TargetID:    assetID,
		Metadata:    map[string]any{"drive_file_id": driveID, "file_name": fileName},
		IPAddress:   c.IP(),
	})

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{
		"asset_id":      assetID,
		"drive_file_id": driveID,
		"preview_url":   fmt.Sprintf("https://drive.google.com/file/d/%s/preview", driveID),
	})
}

// GetAssetAccess returns a zero-trust short-lived presigned URL after verifying group, channel, and role-level rules.
func (e *Env) GetAssetAccess(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, false, false); err != nil {
		return handleRBACErr(c, err)
	}
	download := c.Query("download") == "1"

	var sourceType, fileName, mimeType, storageKey, driveID, driveWebURL string
	err := e.Pool.QueryRow(c.Context(), `
		SELECT source_type, file_name, mime_type, storage_key, drive_file_id, drive_web_url
		FROM assets WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, assetID, groupID).Scan(&sourceType, &fileName, &mimeType, &storageKey, &driveID, &driveWebURL)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "asset not found"})
	}

	if sourceType == "gdrive" {
		var hasToken bool
		_ = e.Pool.QueryRow(c.Context(), `SELECT EXISTS(SELECT 1 FROM oauth_tokens WHERE user_id = $1 AND provider = 'gdrive')`, uid).Scan(&hasToken)
		var streamPath string
		if hasToken {
			if st, serr := security.IssueStreamToken(e.Config.JWTSecret, uid, isOwner, assetID); serr == nil {
				streamPath = fmt.Sprintf("/work-groups/%s/assets/%s/gdrive-stream?st=%s", groupID, assetID, st)
			}
		}
		return c.JSON(fiber.Map{
			"source_type":         "gdrive",
			"preview_embed_url":   fmt.Sprintf("https://drive.google.com/file/d/%s/preview", driveID),
			"drive_web_url":       driveWebURL,
			"has_oauth_streaming": hasToken,
			"stream_proxy_path":   streamPath,
		})
	}

	if e.Store == nil {
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "object storage not configured"})
	}
	url, err := e.Store.PresignGet(c.Context(), storageKey, fileName, mimeType, download, 15*time.Minute)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to generate signed url"})
	}
	return c.JSON(fiber.Map{
		"source_type": "upload",
		"url":         url,
		"expires_in":  900,
	})
}

// StreamGoogleDrive proxies HTTP Range video streams from Google Drive using an encrypted OAuth token.
// Accepts either Authorization: Bearer or a single-asset scoped ?st= stream token for HTML5 <video> elements.
func (e *Env) StreamGoogleDrive(c *fiber.Ctx) error {
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")

	var uid string
	var isOwner bool
	if st := strings.TrimSpace(c.Query("st")); st != "" {
		claims, err := security.ParseToken(e.Config.JWTSecret, st, "stream")
		if err != nil || claims.AssetID != assetID {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid or expired stream token"})
		}
		uid = claims.UserID
		isOwner = claims.IsOrgOwner
	} else {
		authHeader := strings.TrimSpace(c.Get("Authorization"))
		if !strings.HasPrefix(authHeader, "Bearer ") {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "missing auth token"})
		}
		claims, err := security.ParseToken(e.Config.JWTSecret, strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer ")), "access")
		if err != nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid token"})
		}
		uid = claims.UserID
		isOwner = claims.IsOrgOwner
	}

	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, false, false); err != nil {
		return handleRBACErr(c, err)
	}

	var driveID, mimeType string
	err := e.Pool.QueryRow(c.Context(), `
		SELECT drive_file_id, mime_type
		FROM assets WHERE id = $1 AND work_group_id = $2 AND source_type = 'gdrive' AND deleted_at IS NULL
	`, assetID, groupID).Scan(&driveID, &mimeType)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Google Drive asset not found"})
	}

	accessToken, err := e.getGoogleDriveAccessToken(c.Context(), uid)
	if err != nil {
		return c.Status(fiber.StatusPreconditionFailed).JSON(fiber.Map{"error": "connect Google Drive OAuth to use native video streaming"})
	}

	driveURL := fmt.Sprintf("https://www.googleapis.com/drive/v3/files/%s?alt=media", driveID)
	req, err := http.NewRequestWithContext(c.Context(), http.MethodGet, driveURL, nil)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to build Drive request"})
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	if rng := c.Get("Range"); rng != "" {
		req.Header.Set("Range", rng)
	}

	client := &http.Client{
		Transport: &http.Transport{ResponseHeaderTimeout: 15 * time.Second},
	}
	resp, err := client.Do(req)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": "failed to reach Google Drive"})
	}

	c.Status(resp.StatusCode)
	for _, hdr := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"} {
		if v := resp.Header.Get(hdr); v != "" {
			c.Set(hdr, v)
		}
	}
	if c.Get("Content-Type") == "" {
		c.Set("Content-Type", mimeType)
	}
	return c.SendStream(io.ReadCloser(resp.Body))
}

// UpdateAsset updates approval workflow, task link, or granular channel/role-level access rules on an upload.
func (e *Env) UpdateAsset(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, true, false); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		ApprovalStatus      *string  `json:"approval_status"`
		TaskID              *string  `json:"task_id"`
		ClearTask           bool     `json:"clear_task"`
		ChannelID           *string  `json:"channel_id"`
		ClearChannel        bool     `json:"clear_channel"`
		AccessScope         *string  `json:"access_scope"`
		MinRolePosition     *int     `json:"min_role_position"`
		AllowedRoleIDs      []string `json:"allowed_role_ids"`
		HasAllowedRoles     bool     `json:"has_allowed_roles"`
		EditMinRolePosition *int     `json:"edit_min_role_position"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	normalizeOptionalUUIDs(&body.TaskID, &body.ChannelID)
	if body.ApprovalStatus != nil {
		switch *body.ApprovalStatus {
		case "draft", "in_review", "approved", "changes_requested":
		default:
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid approval_status"})
		}
	}
	if err := e.verifyTaskAndPageInGroup(c.Context(), groupID, body.TaskID, nil); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	if body.AccessScope != nil {
		switch *body.AccessScope {
		case "group", "channel", "role_level":
		default:
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "access_scope must be group, channel, or role_level"})
		}
	}
	var allowedRolesPtr *[]byte
	if body.ChannelID != nil || body.HasAllowedRoles {
		var rolesToCheck []string
		if body.HasAllowedRoles {
			rolesToCheck = body.AllowedRoleIDs
		}
		cleanRoles, verr := e.validateAssetScopeInputs(c.Context(), groupID, uid, isOwner, body.ChannelID, rolesToCheck)
		if verr != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": verr.Error()})
		}
		if body.HasAllowedRoles {
			b, _ := json.Marshal(cleanRoles)
			allowedRolesPtr = &b
		}
	}

	var fileName string
	err := e.Pool.QueryRow(c.Context(), `
		UPDATE assets
		SET approval_status        = COALESCE($3, approval_status),
		    task_id                = CASE WHEN $4 THEN NULL ELSE COALESCE($5, task_id) END,
		    channel_id             = CASE WHEN $6 THEN NULL ELSE COALESCE($7, channel_id) END,
		    access_scope           = COALESCE($8, access_scope),
		    min_role_position      = COALESCE($9, min_role_position),
		    allowed_role_ids       = COALESCE($10::jsonb, allowed_role_ids),
		    edit_min_role_position = COALESCE($11, edit_min_role_position)
		WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
		RETURNING file_name
	`, assetID, groupID, body.ApprovalStatus, body.ClearTask, body.TaskID,
		body.ClearChannel, body.ChannelID, body.AccessScope, body.MinRolePosition, allowedRolesPtr, body.EditMinRolePosition).Scan(&fileName)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "asset not found"})
	}
	if body.AccessScope != nil || body.ChannelID != nil || body.MinRolePosition != nil || body.HasAllowedRoles || body.EditMinRolePosition != nil {
		_ = audit.Log(c.Context(), e.Pool, audit.Entry{
			ActorID:     uid,
			WorkGroupID: groupID,
			Action:      "asset.access_updated",
			TargetType:  "asset",
			TargetID:    assetID,
			Metadata:    map[string]any{"access_scope": body.AccessScope, "min_role_position": body.MinRolePosition, "edit_min_role_position": body.EditMinRolePosition},
			IPAddress:   c.IP(),
		})
	}
	if body.ApprovalStatus != nil && (*body.ApprovalStatus == "approved" || *body.ApprovalStatus == "in_review") {
		trigger := "asset." + *body.ApprovalStatus
		e.fireAutomations(groupID, trigger, map[string]string{
			"title":      fileName,
			"asset_name": fileName,
			"status":     *body.ApprovalStatus,
		}, nil)
	}
	return c.JSON(fiber.Map{"ok": true})
}

// DeleteAsset soft-deletes an asset into the 30-day Trash Bin.
func (e *Env) DeleteAsset(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, true, false); err != nil {
		return handleRBACErr(c, err)
	}

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE assets SET deleted_at = NOW() WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, assetID, groupID)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "asset not found"})
	}
	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "asset.trashed",
		TargetType:  "asset",
		TargetID:    assetID,
		IPAddress:   c.IP(),
	})
	return c.JSON(fiber.Map{"trashed": true})
}

// ListTrashAssets returns soft-deleted assets recoverable within 30 days.
func (e *Env) ListTrashAssets(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermViewAssets, isOwner) && !rbac.Has(access.Permissions, rbac.PermViewGroup, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, work_group_id, file_name, mime_type, size_bytes, version_number, source_type,
		       channel_id, access_scope, min_role_position, allowed_role_ids, edit_min_role_position, created_by,
		       created_at, deleted_at
		FROM assets
		WHERE work_group_id = $1 AND deleted_at IS NOT NULL
		ORDER BY deleted_at DESC
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list trashed assets"})
	}
	defer rows.Close()

	items := []AssetDTO{}
	for rows.Next() {
		var a AssetDTO
		var allowedRaw []byte
		if err := rows.Scan(
			&a.ID, &a.WorkGroupID, &a.FileName, &a.MimeType, &a.SizeBytes, &a.VersionNumber, &a.SourceType,
			&a.ChannelID, &a.AccessScope, &a.MinRolePosition, &allowedRaw, &a.EditMinRolePosition, &a.CreatedBy,
			&a.CreatedAt, &a.DeletedAt,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		_ = json.Unmarshal(allowedRaw, &a.AllowedRoleIDs)
		meta := assetAuthMeta{
			WorkGroupID:         a.WorkGroupID,
			ChannelID:           a.ChannelID,
			AccessScope:         a.AccessScope,
			MinRolePosition:     a.MinRolePosition,
			AllowedRoleIDs:      a.AllowedRoleIDs,
			EditMinRolePosition: a.EditMinRolePosition,
			CreatedBy:           a.CreatedBy,
		}
		if !e.canAccessAsset(c.Context(), access, uid, isOwner, meta) {
			continue
		}
		a.CanEdit = canEditAsset(access, uid, isOwner, meta)
		items = append(items, a)
	}
	return c.JSON(fiber.Map{"assets": items})
}

// RestoreAsset restores a soft-deleted asset from the 30-day Trash Bin.
func (e *Env) RestoreAsset(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, true, true); err != nil {
		return handleRBACErr(c, err)
	}

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE assets SET deleted_at = NULL WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NOT NULL
	`, assetID, groupID)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "trashed asset not found"})
	}
	return c.JSON(fiber.Map{"restored": true})
}

// ListAnnotations returns visual image pins and timestamped video remarks for an asset.
func (e *Env) ListAnnotations(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, false, false); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT ma.id, ma.asset_id, ma.author_id,
		       CASE WHEN ma.guest_name <> '' THEN 'Guest: ' || ma.guest_name ELSE COALESCE(u.username, 'member') END,
		       ma.kind, ma.x_percent, ma.y_percent, ma.timestamp_ms, ma.body, ma.resolved, ma.created_at
		FROM media_annotations ma
		JOIN assets a ON a.id = ma.asset_id
		LEFT JOIN users u ON u.id = ma.author_id
		WHERE ma.asset_id = $1 AND a.work_group_id = $2 AND a.deleted_at IS NULL
		ORDER BY ma.timestamp_ms ASC NULLS LAST, ma.created_at ASC
	`, assetID, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list remarks"})
	}
	defer rows.Close()

	items := []AnnotationDTO{}
	for rows.Next() {
		var an AnnotationDTO
		if err := rows.Scan(&an.ID, &an.AssetID, &an.AuthorID, &an.AuthorUsername, &an.Kind, &an.XPercent, &an.YPercent, &an.TimestampMs, &an.Body, &an.Resolved, &an.CreatedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		items = append(items, an)
	}
	return c.JSON(fiber.Map{"annotations": items})
}

// CreateAnnotation adds an image (x%, y%) pin, video timestamp remark, or general comment.
func (e *Env) CreateAnnotation(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, false, false); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Kind        string   `json:"kind"`
		XPercent    *float64 `json:"x_percent"`
		YPercent    *float64 `json:"y_percent"`
		TimestampMs *int64   `json:"timestamp_ms"`
		Body        string   `json:"body"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	text := strings.TrimSpace(body.Body)
	if text == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "remark text is required"})
	}
	if body.Kind == "" {
		body.Kind = "comment"
	}
	switch body.Kind {
	case "pin", "timestamp", "comment":
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "kind must be pin, timestamp, or comment"})
	}

	var exists bool
	_ = e.Pool.QueryRow(c.Context(), `SELECT EXISTS(SELECT 1 FROM assets WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL)`, assetID, groupID).Scan(&exists)
	if !exists {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "asset not found"})
	}

	var an AnnotationDTO
	err := e.Pool.QueryRow(c.Context(), `
		INSERT INTO media_annotations (asset_id, author_id, kind, x_percent, y_percent, timestamp_ms, body)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id, asset_id, author_id, kind, x_percent, y_percent, timestamp_ms, body, resolved, created_at
	`, assetID, uid, body.Kind, body.XPercent, body.YPercent, body.TimestampMs, text).Scan(
		&an.ID, &an.AssetID, &an.AuthorID, &an.Kind, &an.XPercent, &an.YPercent, &an.TimestampMs, &an.Body, &an.Resolved, &an.CreatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to save remark"})
	}
	_ = e.Pool.QueryRow(c.Context(), `SELECT username FROM users WHERE id = $1`, uid).Scan(&an.AuthorUsername)

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"annotation": an})
}

// ToggleAnnotationResolve resolves or re-opens a creative feedback pin/remark.
func (e *Env) ToggleAnnotationResolve(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	annID := c.Params("annotationId")
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, false, false); err != nil {
		return handleRBACErr(c, err)
	}

	var resolved bool
	err := e.Pool.QueryRow(c.Context(), `
		UPDATE media_annotations ma
		SET resolved = NOT ma.resolved
		FROM assets a
		WHERE ma.id = $1 AND ma.asset_id = $2 AND a.id = ma.asset_id AND a.work_group_id = $3
		RETURNING ma.resolved
	`, annID, assetID, groupID).Scan(&resolved)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "remark not found"})
	}
	return c.JSON(fiber.Map{"resolved": resolved})
}

// HandleLocalStoragePut handles HMAC-signed single or multipart chunk PUT uploads when MinIO/R2 is offline in dev.
func (e *Env) HandleLocalStoragePut(c *fiber.Ctx) error {
	if e.Store == nil || !e.Store.IsLocalFallback() {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "local storage not enabled"})
	}
	key := c.Query("key")
	uploadID := c.Query("uploadId")
	partNumStr := c.Query("partNumber")
	expStr := c.Query("exp")
	sigHex := c.Query("sig")

	if err := e.Store.VerifyLocalRequest("put", key, uploadID, partNumStr, "", "", "", expStr, sigHex); err != nil {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": err.Error()})
	}
	var partNum int32
	if partNumStr != "" {
		n, err := strconv.ParseInt(partNumStr, 10, 32)
		if err != nil || n < 1 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid partNumber"})
		}
		partNum = int32(n)
	}
	etag, err := e.Store.SaveLocalUpload(key, uploadID, partNum, c.Body())
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	c.Set("ETag", etag)
	return c.SendStatus(fiber.StatusOK)
}

// HandleLocalStorageGet serves HMAC-signed local fallback uploads with safe Content-Disposition & nosniff headers.
func (e *Env) HandleLocalStorageGet(c *fiber.Ctx) error {
	if e.Store == nil || !e.Store.IsLocalFallback() {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "local storage not enabled"})
	}
	key := c.Query("key")
	name := c.Query("name")
	mimeType := c.Query("mime")
	dl := c.Query("dl")
	expStr := c.Query("exp")
	sigHex := c.Query("sig")

	if err := e.Store.VerifyLocalRequest("get", key, "", "", name, mimeType, dl, expStr, sigHex); err != nil {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": err.Error()})
	}
	absPath, disp, safeMime, err := e.Store.OpenLocalObject(key, name, mimeType, dl == "1")
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": err.Error()})
	}
	c.Set("X-Content-Type-Options", "nosniff")
	c.Set("Content-Type", safeMime)
	c.Set("Content-Disposition", disp)
	c.Set("Cache-Control", "private, max-age=300")
	// Allow safe inline PDF/media embedding from configured frontend origin while blocking downloads/active content.
	if disp == "inline" && storage.IsSafeInlineMime(safeMime) {
		c.Response().Header.Del("X-Frame-Options")
		c.Set("Content-Security-Policy", inlineFrameCSP(e.Config.FrontendOrigin))
	}
	return c.SendFile(absPath, false)
}

func inlineFrameCSP(frontendOrigin string) string {
	origins := make([]string, 0, 2)
	for _, part := range strings.Split(frontendOrigin, ",") {
		p := strings.TrimSpace(part)
		if p != "" && p != "*" {
			origins = append(origins, p)
		}
	}
	if len(origins) == 0 {
		return "frame-ancestors 'self'"
	}
	return "frame-ancestors 'self' " + strings.Join(origins, " ")
}
