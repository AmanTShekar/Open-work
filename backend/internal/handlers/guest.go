package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/security"
	"github.com/nexus-collab/backend/internal/storage"
)

// GuestShareDTO represents a scoped external review link created for an asset.
type GuestShareDTO struct {
	ID            string     `json:"id"`
	Token         string     `json:"token"`
	AssetID       string     `json:"asset_id"`
	Title         string     `json:"title"`
	HasPassword   bool       `json:"has_password"`
	AllowComments bool       `json:"allow_comments"`
	AllowDownload bool       `json:"allow_download"`
	ExpiresAt     time.Time  `json:"expires_at"`
	RevokedAt     *time.Time `json:"revoked_at,omitempty"`
	ViewCount     int        `json:"view_count"`
	LastViewedAt  *time.Time `json:"last_viewed_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
}

// ListGuestShares lists active and revoked share links for a creative asset.
func (e *Env) ListGuestShares(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, false, false); err != nil {
		return handleRBACErr(c, err)
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, token, asset_id, title, (password_hash <> ''), allow_comments, allow_download,
		       expires_at, revoked_at, view_count, last_viewed_at, created_at
		FROM guest_share_links
		WHERE work_group_id = $1 AND asset_id = $2
		ORDER BY created_at DESC
		LIMIT 30
	`, groupID, assetID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list guest shares"})
	}
	defer rows.Close()

	shares := []GuestShareDTO{}
	for rows.Next() {
		var s GuestShareDTO
		if err := rows.Scan(
			&s.ID, &s.Token, &s.AssetID, &s.Title, &s.HasPassword, &s.AllowComments, &s.AllowDownload,
			&s.ExpiresAt, &s.RevokedAt, &s.ViewCount, &s.LastViewedAt, &s.CreatedAt,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		shares = append(shares, s)
	}
	return c.JSON(fiber.Map{"shares": shares})
}

// CreateGuestShare creates an expiring, password-optional client review link strictly scoped to one asset.
func (e *Env) CreateGuestShare(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	assetID := c.Params("assetId")
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, true, false); err != nil {
		return handleRBACErr(c, err)
	}

	var fileName string
	err := e.Pool.QueryRow(c.Context(), `
		SELECT file_name FROM assets WHERE id = $1 AND work_group_id = $2 AND deleted_at IS NULL
	`, assetID, groupID).Scan(&fileName)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "asset not found in work group"})
	}

	var body struct {
		Title          string `json:"title"`
		Password       string `json:"password"`
		ExpiresInHours int    `json:"expires_in_hours"`
		AllowComments  *bool  `json:"allow_comments"`
		AllowDownload  bool   `json:"allow_download"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}

	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = "Client Review: " + fileName
	}
	hours := body.ExpiresInHours
	if hours <= 0 {
		hours = 168 // 7 days default
	}
	if hours > 2160 {
		hours = 2160 // 90 days max
	}
	allowComments := true
	if body.AllowComments != nil {
		allowComments = *body.AllowComments
	}

	var pwHash string
	if body.Password != "" {
		h, err := security.HashPassword(body.Password)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "share password " + err.Error()})
		}
		pwHash = h
	}

	rawToken, _, err := security.GenerateToken(24)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "token generation failed"})
	}
	expiresAt := time.Now().UTC().Add(time.Duration(hours) * time.Hour)

	var s GuestShareDTO
	err = e.Pool.QueryRow(c.Context(), `
		INSERT INTO guest_share_links (token, work_group_id, asset_id, title, password_hash, allow_comments, allow_download, created_by, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		RETURNING id, token, asset_id, title, (password_hash <> ''), allow_comments, allow_download, expires_at, revoked_at, view_count, last_viewed_at, created_at
	`, rawToken, groupID, assetID, title, pwHash, allowComments, body.AllowDownload, uid, expiresAt).Scan(
		&s.ID, &s.Token, &s.AssetID, &s.Title, &s.HasPassword, &s.AllowComments, &s.AllowDownload,
		&s.ExpiresAt, &s.RevokedAt, &s.ViewCount, &s.LastViewedAt, &s.CreatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create guest share link"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "guest_share.created",
		TargetType:  "guest_share_link",
		TargetID:    s.ID,
		Metadata:    map[string]any{"asset_id": assetID, "has_password": s.HasPassword, "expires_at": expiresAt},
		IPAddress:   c.IP(),
	})

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"share": s})
}

// RevokeGuestShare invalidates an external guest share link immediately.
func (e *Env) RevokeGuestShare(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	shareID := c.Params("shareId")
	var assetID string
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT asset_id FROM guest_share_links WHERE id = $1 AND work_group_id = $2
	`, shareID, groupID).Scan(&assetID); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "active guest share not found"})
	}
	if _, _, err := e.authorizeExistingAsset(c.Context(), groupID, assetID, uid, isOwner, true, false); err != nil {
		return handleRBACErr(c, err)
	}

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE guest_share_links SET revoked_at = NOW()
		WHERE id = $1 AND work_group_id = $2 AND revoked_at IS NULL
	`, shareID, groupID)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "active guest share not found"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "guest_share.revoked",
		TargetType:  "guest_share_link",
		TargetID:    shareID,
		IPAddress:   c.IP(),
	})
	return c.JSON(fiber.Map{"revoked": true})
}

type guestShareRow struct {
	ID            string
	AssetID       string
	Title         string
	PasswordHash  string
	AllowComments bool
	AllowDownload bool
	ExpiresAt     time.Time
	CreatedBy     *string
	SourceType    string
	FileName      string
	MimeType      string
	SizeBytes     int64
	StorageKey    string
	DriveFileID   string
	DriveWebURL   string
	Approval      string
	VersionNum    int
	ZipRaw        []byte
}

func (e *Env) loadActiveGuestShare(ctx context.Context, token string) (*guestShareRow, error) {
	if e.Pool == nil || token == "" {
		return nil, errors.New("unavailable")
	}
	var row guestShareRow
	err := e.Pool.QueryRow(ctx, `
		SELECT gs.id, gs.asset_id, gs.title, gs.password_hash, gs.allow_comments, gs.allow_download,
		       gs.expires_at, gs.created_by,
		       a.source_type, a.file_name, a.mime_type, a.size_bytes, a.storage_key,
		       a.drive_file_id, a.drive_web_url, a.approval_status, a.version_number, a.zip_manifest
		FROM guest_share_links gs
		JOIN assets a ON a.id = gs.asset_id
		JOIN work_groups wg ON wg.id = gs.work_group_id
		WHERE gs.token = $1
		  AND gs.revoked_at IS NULL
		  AND gs.expires_at > NOW()
		  AND a.deleted_at IS NULL
		  AND wg.archived_at IS NULL
	`, token).Scan(
		&row.ID, &row.AssetID, &row.Title, &row.PasswordHash, &row.AllowComments, &row.AllowDownload,
		&row.ExpiresAt, &row.CreatedBy,
		&row.SourceType, &row.FileName, &row.MimeType, &row.SizeBytes, &row.StorageKey,
		&row.DriveFileID, &row.DriveWebURL, &row.Approval, &row.VersionNum, &row.ZipRaw,
	)
	if err != nil {
		return nil, err
	}
	return &row, nil
}

func (e *Env) buildGuestPortalPayload(ctx context.Context, token string, row *guestShareRow, guestTok string) fiber.Map {
	var manifest []storage.ZipEntry
	_ = json.Unmarshal(row.ZipRaw, &manifest)
	if manifest == nil {
		manifest = []storage.ZipEntry{}
	}

	assetPayload := fiber.Map{
		"id":              row.AssetID,
		"source_type":     row.SourceType,
		"file_name":       row.FileName,
		"mime_type":       row.MimeType,
		"size_bytes":      row.SizeBytes,
		"approval_status": row.Approval,
		"version_number":  row.VersionNum,
		"zip_manifest":    manifest,
	}

	if row.SourceType == "gdrive" {
		assetPayload["preview_embed_url"] = fmt.Sprintf("https://drive.google.com/file/d/%s/preview", row.DriveFileID)
		if row.AllowDownload {
			assetPayload["drive_web_url"] = row.DriveWebURL
		}
		if row.CreatedBy != nil && *row.CreatedBy != "" && guestTok != "" {
			var hasOAuth bool
			_ = e.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM oauth_tokens WHERE user_id = $1 AND provider = 'gdrive')`, *row.CreatedBy).Scan(&hasOAuth)
			if hasOAuth {
				assetPayload["has_oauth_streaming"] = true
				assetPayload["stream_proxy_path"] = fmt.Sprintf("/guest/%s/stream?gt=%s", token, guestTok)
			}
		}
	} else if e.Store != nil && row.StorageKey != "" {
		if url, err := e.Store.PresignGet(ctx, row.StorageKey, row.FileName, row.MimeType, false, 15*time.Minute); err == nil {
			assetPayload["url"] = url
		}
		if row.AllowDownload {
			if dlURL, err := e.Store.PresignGet(ctx, row.StorageKey, row.FileName, row.MimeType, true, 15*time.Minute); err == nil {
				assetPayload["download_url"] = dlURL
			}
		}
	}

	rows, _ := e.Pool.Query(ctx, `
		SELECT ma.id, ma.asset_id, ma.author_id,
		       CASE WHEN ma.guest_name <> '' THEN 'Guest: ' || ma.guest_name ELSE COALESCE(u.username, 'member') END,
		       ma.kind, ma.x_percent, ma.y_percent, ma.timestamp_ms, ma.body, ma.resolved, ma.created_at
		FROM media_annotations ma
		LEFT JOIN users u ON u.id = ma.author_id
		WHERE ma.asset_id = $1
		ORDER BY ma.timestamp_ms ASC NULLS LAST, ma.created_at ASC
	`, row.AssetID)
	annotations := []AnnotationDTO{}
	if rows != nil {
		defer rows.Close()
		for rows.Next() {
			var an AnnotationDTO
			if rows.Scan(&an.ID, &an.AssetID, &an.AuthorID, &an.AuthorUsername, &an.Kind, &an.XPercent, &an.YPercent, &an.TimestampMs, &an.Body, &an.Resolved, &an.CreatedAt) == nil {
				annotations = append(annotations, an)
			}
		}
	}

	return fiber.Map{
		"share": fiber.Map{
			"id":                row.ID,
			"title":             row.Title,
			"requires_password": row.PasswordHash != "",
			"allow_comments":    row.AllowComments,
			"allow_download":    row.AllowDownload,
			"expires_at":        row.ExpiresAt,
		},
		"guest_token": guestTok,
		"asset":       assetPayload,
		"annotations": annotations,
	}
}

// GetGuestPortal resolves a public client review share link without exposing internal workspace data.
func (e *Env) GetGuestPortal(c *fiber.Ctx) error {
	token := strings.TrimSpace(c.Params("token"))
	row, err := e.loadActiveGuestShare(c.Context(), token)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "share link not found, revoked, or expired"})
	}

	if row.PasswordHash != "" {
		// Allow returning unlocked portal immediately if caller already supplies a valid scoped guest token
		gt := extractGuestToken(c)
		if gt != "" {
			if claims, perr := security.ParseToken(e.Config.JWTSecret, gt, "guest"); perr == nil && claims.GuestShareID == row.ID && claims.AssetID == row.AssetID {
				return c.JSON(e.buildGuestPortalPayload(c.Context(), token, row, gt))
			}
		}
		return c.JSON(fiber.Map{
			"share": fiber.Map{
				"id":                row.ID,
				"title":             row.Title,
				"requires_password": true,
				"allow_comments":    row.AllowComments,
				"allow_download":    row.AllowDownload,
				"expires_at":        row.ExpiresAt,
			},
		})
	}

	_, _ = e.Pool.Exec(c.Context(), `UPDATE guest_share_links SET view_count = view_count + 1, last_viewed_at = NOW() WHERE id = $1`, row.ID)
	guestTok, _ := security.IssueGuestToken(e.Config.JWTSecret, row.ID, row.AssetID)
	return c.JSON(e.buildGuestPortalPayload(c.Context(), token, row, guestTok))
}

// VerifyGuestSharePassword unlocks a password-protected share link and issues a single-asset guest JWT.
func (e *Env) VerifyGuestSharePassword(c *fiber.Ctx) error {
	token := strings.TrimSpace(c.Params("token"))
	row, err := e.loadActiveGuestShare(c.Context(), token)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "share link not found, revoked, or expired"})
	}

	var body struct {
		Password string `json:"password"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "password required"})
	}
	if row.PasswordHash != "" {
		ok, err := security.VerifyPassword(body.Password, row.PasswordHash)
		if err != nil || !ok {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "incorrect share password"})
		}
	}

	_, _ = e.Pool.Exec(c.Context(), `UPDATE guest_share_links SET view_count = view_count + 1, last_viewed_at = NOW() WHERE id = $1`, row.ID)
	guestTok, err := security.IssueGuestToken(e.Config.JWTSecret, row.ID, row.AssetID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to issue guest token"})
	}
	return c.JSON(e.buildGuestPortalPayload(c.Context(), token, row, guestTok))
}

// GuestStreamGoogleDrive proxies HTTP Range streams strictly for an authorized guest share token.
func (e *Env) GuestStreamGoogleDrive(c *fiber.Ctx) error {
	token := strings.TrimSpace(c.Params("token"))
	row, err := e.loadActiveGuestShare(c.Context(), token)
	if err != nil || row.SourceType != "gdrive" || row.CreatedBy == nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "guest media stream unavailable"})
	}

	gt := extractGuestToken(c)
	claims, err := security.ParseToken(e.Config.JWTSecret, gt, "guest")
	if err != nil || claims.GuestShareID != row.ID || claims.AssetID != row.AssetID {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "valid guest stream token required"})
	}

	accessToken, err := e.getGoogleDriveAccessToken(c.Context(), *row.CreatedBy)
	if err != nil {
		return c.Status(fiber.StatusPreconditionFailed).JSON(fiber.Map{"error": "Google Drive OAuth streaming unavailable"})
	}

	driveURL := fmt.Sprintf("https://www.googleapis.com/drive/v3/files/%s?alt=media", row.DriveFileID)
	req, err := http.NewRequestWithContext(c.Context(), http.MethodGet, driveURL, nil)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "request error"})
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	if rng := c.Get("Range"); rng != "" {
		req.Header.Set("Range", rng)
	}

	client := &http.Client{Transport: &http.Transport{ResponseHeaderTimeout: 15 * time.Second}}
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
		c.Set("Content-Type", row.MimeType)
	}
	return c.SendStream(io.ReadCloser(resp.Body))
}

// CreateGuestAnnotation allows an external reviewer to drop pins, video timestamps, or feedback remarks on a shared asset.
func (e *Env) CreateGuestAnnotation(c *fiber.Ctx) error {
	token := strings.TrimSpace(c.Params("token"))
	row, err := e.loadActiveGuestShare(c.Context(), token)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "share link not found, revoked, or expired"})
	}
	if !row.AllowComments {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "feedback comments are disabled for this link"})
	}
	if row.PasswordHash != "" {
		gt := extractGuestToken(c)
		claims, err := security.ParseToken(e.Config.JWTSecret, gt, "guest")
		if err != nil || claims.GuestShareID != row.ID || claims.AssetID != row.AssetID {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "unlock the share password first"})
		}
	}

	var body struct {
		GuestName   string   `json:"guest_name"`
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
	if text == "" || len(text) > 2000 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "feedback comment must be 1-2000 characters"})
	}
	guestName := strings.TrimSpace(body.GuestName)
	if guestName == "" {
		guestName = "Client Reviewer"
	}
	if len(guestName) > 60 {
		guestName = guestName[:60]
	}
	if body.Kind == "" {
		body.Kind = "comment"
	}
	switch body.Kind {
	case "pin", "timestamp", "comment":
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "kind must be pin, timestamp, or comment"})
	}
	if body.XPercent != nil && (*body.XPercent < 0 || *body.XPercent > 100) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "x_percent out of range"})
	}
	if body.YPercent != nil && (*body.YPercent < 0 || *body.YPercent > 100) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "y_percent out of range"})
	}

	var an AnnotationDTO
	err = e.Pool.QueryRow(c.Context(), `
		INSERT INTO media_annotations (asset_id, author_id, guest_name, kind, x_percent, y_percent, timestamp_ms, body)
		VALUES ($1, NULL, $2, $3, $4, $5, $6, $7)
		RETURNING id, asset_id, author_id, kind, x_percent, y_percent, timestamp_ms, body, resolved, created_at
	`, row.AssetID, guestName, body.Kind, body.XPercent, body.YPercent, body.TimestampMs, text).Scan(
		&an.ID, &an.AssetID, &an.AuthorID, &an.Kind, &an.XPercent, &an.YPercent, &an.TimestampMs, &an.Body, &an.Resolved, &an.CreatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to save guest feedback"})
	}
	an.AuthorUsername = "Guest: " + guestName

	// Notify the asset creator in real time when a client leaves feedback
	if row.CreatedBy != nil && *row.CreatedBy != "" {
		var groupID string
		_ = e.Pool.QueryRow(c.Context(), `SELECT work_group_id FROM assets WHERE id = $1`, row.AssetID).Scan(&groupID)
		title := fmt.Sprintf("Client feedback on %s", row.FileName)
		notifBody := fmt.Sprintf("%s: %s", guestName, text)
		link := fmt.Sprintf("/groups/%s/media", groupID)
		var nID string
		var nCreated time.Time
		if err := e.Pool.QueryRow(c.Context(), `
			INSERT INTO notifications (user_id, kind, title, body, link)
			VALUES ($1, 'guest_feedback', $2, $3, $4)
			RETURNING id, created_at
		`, *row.CreatedBy, title, notifBody, link).Scan(&nID, &nCreated); err == nil && e.Hub != nil {
			e.Hub.BroadcastUser(*row.CreatedBy, "notification.created", "", map[string]any{
				"id":         nID,
				"kind":       "guest_feedback",
				"title":      title,
				"body":       notifBody,
				"link":       link,
				"read_at":    nil,
				"created_at": nCreated,
			})
		}
	}

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"annotation": an})
}

func extractGuestToken(c *fiber.Ctx) string {
	if gt := strings.TrimSpace(c.Query("gt")); gt != "" {
		return gt
	}
	if gt := strings.TrimSpace(c.Get("X-Guest-Token")); gt != "" {
		return gt
	}
	auth := strings.TrimSpace(c.Get("Authorization"))
	if strings.HasPrefix(auth, "Bearer ") {
		return strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
	}
	return ""
}
