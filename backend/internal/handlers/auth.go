package handlers

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/security"
)

var usernameRe = regexp.MustCompile(`^[a-zA-Z0-9_.-]{3,32}$`)

// Register creates a new user account. The very first user automatically becomes Org Owner.
func (e *Env) Register(c *fiber.Ctx) error {
	var body struct {
		Email       string `json:"email"`
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
		Password    string `json:"password"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	email := strings.ToLower(strings.TrimSpace(body.Email))
	username := strings.ToLower(strings.TrimSpace(body.Username))
	displayName := strings.TrimSpace(body.DisplayName)
	if email == "" || !strings.Contains(email, "@") {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "valid email is required"})
	}
	if !usernameRe.MatchString(username) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "username must be 3-32 chars (letters, numbers, _ . -)"})
	}
	if displayName == "" {
		displayName = username
	}

	pwHash, err := security.HashPassword(body.Password)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	var userCount int
	if err := tx.QueryRow(c.Context(), `SELECT COUNT(*) FROM users`).Scan(&userCount); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	isFirstOwner := userCount == 0
	userTag, err := generateUniqueUserTag(c.Context(), tx)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "could not assign special user ID"})
	}

	u, err := scanUserSummary(tx.QueryRow(c.Context(), `
		INSERT INTO users (email, username, display_name, user_tag, password_hash, is_org_owner)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING `+userSummarySelectCols,
		email, username, displayName, userTag, pwHash, isFirstOwner))
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "email or username already registered"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "could not create user"})
	}

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	accessToken, err := e.issueSessionPair(c.Context(), c, u.ID, u.IsOrgOwner)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "could not create session"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    u.ID,
		Action:     "auth.register",
		TargetType: "user",
		TargetID:   u.ID,
		Metadata:   map[string]any{"is_org_owner": u.IsOrgOwner},
		IPAddress:  c.IP(),
	})

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{
		"access_token": accessToken,
		"user":         u,
	})
}

// Login authenticates credentials and either returns a session or requires a TOTP 2FA verification step.
func (e *Env) Login(c *fiber.Ctx) error {
	var body struct {
		Identifier string `json:"identifier"` // email or username
		Password   string `json:"password"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	ident := strings.ToLower(strings.TrimSpace(body.Identifier))
	var pwHash string
	u, err := scanUserSummary(e.Pool.QueryRow(c.Context(), `
		SELECT `+userSummarySelectCols+`, password_hash
		FROM users
		WHERE email = $1 OR username = $1
	`, ident), &pwHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid credentials"})
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	if !u.IsActive {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "account is deactivated"})
	}

	ok, err := security.VerifyPassword(body.Password, pwHash)
	if err != nil || !ok {
		_ = audit.Log(c.Context(), e.Pool, audit.Entry{
			ActorID:    u.ID,
			Action:     "auth.login_failed",
			TargetType: "user",
			TargetID:   u.ID,
			IPAddress:  c.IP(),
		})
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid credentials"})
	}

	var twoFAEnabled bool
	err = e.Pool.QueryRow(c.Context(), `SELECT enabled FROM user_2fa WHERE user_id = $1`, u.ID).Scan(&twoFAEnabled)
	if err == nil && twoFAEnabled {
		pendingToken, err := security.IssuePending2FAToken(e.Config.JWTSecret, u.ID, u.IsOrgOwner)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "could not issue 2fa challenge"})
		}
		return c.JSON(fiber.Map{
			"requires_2fa":      true,
			"pending_2fa_token": pendingToken,
		})
	}

	accessToken, err := e.issueSessionPair(c.Context(), c, u.ID, u.IsOrgOwner)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "could not create session"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    u.ID,
		Action:     "auth.login",
		TargetType: "user",
		TargetID:   u.ID,
		IPAddress:  c.IP(),
	})

	return c.JSON(fiber.Map{
		"requires_2fa": false,
		"access_token": accessToken,
		"user":         u,
	})
}

// Verify2FALogin validates a TOTP code or one-time recovery code using the pending 2FA token.
func (e *Env) Verify2FALogin(c *fiber.Ctx) error {
	var body struct {
		PendingToken string `json:"pending_2fa_token"`
		Code         string `json:"code"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	claims, err := security.ParseToken(e.Config.JWTSecret, body.PendingToken, "pending_2fa")
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "expired or invalid 2fa token"})
	}

	var secretEnc []byte
	var recoveryRaw []byte
	var enabled bool
	err = e.Pool.QueryRow(c.Context(), `
		SELECT totp_secret_enc, recovery_codes_hashes, enabled
		FROM user_2fa WHERE user_id = $1
	`, claims.UserID).Scan(&secretEnc, &recoveryRaw, &enabled)
	if err != nil || !enabled {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "2fa not configured"})
	}

	secretPlain, err := security.DecryptAESGCM(e.Config.EncryptionKey, secretEnc)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to decrypt 2fa secret"})
	}

	code := strings.TrimSpace(body.Code)
	verified := security.VerifyTOTP(code, string(secretPlain))

	if !verified {
		// Fallback: check one-time recovery codes and burn on match.
		var hashes []string
		_ = json.Unmarshal(recoveryRaw, &hashes)
		targetHash := security.HashToken(strings.ToUpper(code))
		remaining := make([]string, 0, len(hashes))
		for _, h := range hashes {
			if h == targetHash && !verified {
				verified = true
				continue
			}
			remaining = append(remaining, h)
		}
		if verified {
			updatedJSON, _ := json.Marshal(remaining)
			_, _ = e.Pool.Exec(c.Context(), `UPDATE user_2fa SET recovery_codes_hashes = $2 WHERE user_id = $1`, claims.UserID, updatedJSON)
		}
	}

	if !verified {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid 2fa or recovery code"})
	}

	u, err := scanUserSummary(e.Pool.QueryRow(c.Context(), `
		SELECT `+userSummarySelectCols+`
		FROM users WHERE id = $1
	`, claims.UserID))
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "user not found"})
	}
	if !u.IsActive {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "account is deactivated"})
	}

	accessToken, err := e.issueSessionPair(c.Context(), c, u.ID, u.IsOrgOwner)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "could not create session"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    u.ID,
		Action:     "auth.login_2fa",
		TargetType: "user",
		TargetID:   u.ID,
		IPAddress:  c.IP(),
	})

	return c.JSON(fiber.Map{
		"access_token": accessToken,
		"user":         u,
	})
}

// Refresh rotates the HttpOnly refresh token and returns a fresh 15-minute access token.
func (e *Env) Refresh(c *fiber.Ctx) error {
	rawCookie := c.Cookies(refreshCookieName)
	if rawCookie == "" {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "missing refresh session"})
	}
	tokenHash := security.HashToken(rawCookie)

	// Atomically revoke & claim the refresh session in a single query to prevent concurrent reuse races.
	var userID string
	var isOwner bool
	err := e.Pool.QueryRow(c.Context(), `
		UPDATE sessions s
		SET revoked_at = NOW()
		FROM users u
		WHERE s.refresh_token_hash = $1
		  AND s.revoked_at IS NULL
		  AND s.expires_at > NOW()
		  AND u.id = s.user_id
		  AND u.is_active = TRUE
		RETURNING s.user_id, u.is_org_owner
	`, tokenHash).Scan(&userID, &isOwner)
	if err != nil {
		e.clearRefreshCookie(c)
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "session expired or revoked"})
	}

	accessToken, err := e.issueSessionPair(c.Context(), c, userID, isOwner)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "could not rotate session"})
	}
	return c.JSON(fiber.Map{"access_token": accessToken})
}

// Logout revokes the current refresh session and clears the cookie.
func (e *Env) Logout(c *fiber.Ctx) error {
	rawCookie := c.Cookies(refreshCookieName)
	if rawCookie != "" {
		_, _ = e.Pool.Exec(c.Context(), `UPDATE sessions SET revoked_at = NOW() WHERE refresh_token_hash = $1`, security.HashToken(rawCookie))
	}
	e.clearRefreshCookie(c)
	return c.JSON(fiber.Map{"ok": true})
}

// Me returns the authenticated user's profile and 2FA status.
func (e *Env) Me(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	u, err := scanUserSummary(e.Pool.QueryRow(c.Context(), `
		SELECT `+userSummarySelectCols+`
		FROM users WHERE id = $1
	`, uid))
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}

	var twoFAEnabled bool
	_ = e.Pool.QueryRow(c.Context(), `SELECT enabled FROM user_2fa WHERE user_id = $1`, uid).Scan(&twoFAEnabled)

	return c.JSON(fiber.Map{
		"user":        u,
		"two_fa":      twoFAEnabled,
	})
}

// Setup2FA generates a new encrypted TOTP secret and otpauth provisioning URL.
func (e *Env) Setup2FA(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var email string
	if err := e.Pool.QueryRow(c.Context(), `SELECT email FROM users WHERE id = $1`, uid).Scan(&email); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}

	secret, otpauthURL, err := security.GenerateTOTP(email)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to generate 2fa secret"})
	}
	secretEnc, err := security.EncryptAESGCM(e.Config.EncryptionKey, []byte(secret))
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to encrypt secret"})
	}

	_, err = e.Pool.Exec(c.Context(), `
		INSERT INTO user_2fa (user_id, totp_secret_enc, enabled)
		VALUES ($1, $2, FALSE)
		ON CONFLICT (user_id) DO UPDATE SET totp_secret_enc = EXCLUDED.totp_secret_enc, enabled = FALSE, updated_at = NOW()
	`, uid, secretEnc)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to store 2fa setup"})
	}

	return c.JSON(fiber.Map{
		"secret":      secret,
		"otpauth_url": otpauthURL,
	})
}

// Enable2FA verifies the user's first TOTP code, enables 2FA, and returns 8 one-time recovery codes.
func (e *Env) Enable2FA(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var body struct {
		Code string `json:"code"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	var secretEnc []byte
	if err := e.Pool.QueryRow(c.Context(), `SELECT totp_secret_enc FROM user_2fa WHERE user_id = $1`, uid).Scan(&secretEnc); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "run 2fa setup first"})
	}
	secretPlain, err := security.DecryptAESGCM(e.Config.EncryptionKey, secretEnc)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to decrypt 2fa secret"})
	}

	if !security.VerifyTOTP(body.Code, string(secretPlain)) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid authenticator code"})
	}

	plainCodes, hashes, err := security.GenerateRecoveryCodes()
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to generate recovery codes"})
	}
	hashesJSON, _ := json.Marshal(hashes)

	_, err = e.Pool.Exec(c.Context(), `
		UPDATE user_2fa SET enabled = TRUE, recovery_codes_hashes = $2, updated_at = NOW()
		WHERE user_id = $1
	`, uid, hashesJSON)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "could not enable 2fa"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    uid,
		Action:     "auth.2fa_enabled",
		TargetType: "user",
		TargetID:   uid,
		IPAddress:  c.IP(),
	})

	return c.JSON(fiber.Map{
		"enabled":        true,
		"recovery_codes": plainCodes,
	})
}

// Disable2FA disables 2FA after verifying current password.
func (e *Env) Disable2FA(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var body struct {
		Password string `json:"password"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}
	var pwHash string
	if err := e.Pool.QueryRow(c.Context(), `SELECT password_hash FROM users WHERE id = $1`, uid).Scan(&pwHash); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}
	ok, _ := security.VerifyPassword(body.Password, pwHash)
	if !ok {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid password"})
	}

	_, _ = e.Pool.Exec(c.Context(), `DELETE FROM user_2fa WHERE user_id = $1`, uid)
	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    uid,
		Action:     "auth.2fa_disabled",
		TargetType: "user",
		TargetID:   uid,
		IPAddress:  c.IP(),
	})
	return c.JSON(fiber.Map{"enabled": false})
}

// ListSessions returns active non-revoked sessions for the authenticated user.
func (e *Env) ListSessions(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, user_agent, ip_address, expires_at, created_at
		FROM sessions
		WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
		ORDER BY created_at DESC
	`, uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list sessions"})
	}
	defer rows.Close()

	type sessionItem struct {
		ID        string    `json:"id"`
		UserAgent string    `json:"user_agent"`
		IPAddress string    `json:"ip_address"`
		ExpiresAt time.Time `json:"expires_at"`
		CreatedAt time.Time `json:"created_at"`
	}
	items := []sessionItem{}
	for rows.Next() {
		var s sessionItem
		if err := rows.Scan(&s.ID, &s.UserAgent, &s.IPAddress, &s.ExpiresAt, &s.CreatedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		items = append(items, s)
	}
	return c.JSON(fiber.Map{"sessions": items})
}

// RevokeSession revokes a specific active device session belonging to the user.
func (e *Env) RevokeSession(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	sessionID := c.Params("sessionId")
	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
	`, sessionID, uid)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "active session not found"})
	}
	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    uid,
		Action:     "auth.session_revoked",
		TargetType: "session",
		TargetID:   sessionID,
		IPAddress:  c.IP(),
	})
	return c.JSON(fiber.Map{"revoked": true})
}

// ChangePassword verifies current password, updates hash with Argon2id, and revokes all active sessions.
func (e *Env) ChangePassword(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var body struct {
		CurrentPassword string `json:"current_password"`
		NewPassword     string `json:"new_password"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	var pwHash string
	if err := e.Pool.QueryRow(c.Context(), `SELECT password_hash FROM users WHERE id = $1`, uid).Scan(&pwHash); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}
	ok, _ := security.VerifyPassword(body.CurrentPassword, pwHash)
	if !ok {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "current password is incorrect"})
	}

	newHash, err := security.HashPassword(body.NewPassword)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	if _, err := e.Pool.Exec(c.Context(), `UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1`, uid, newHash); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to update password"})
	}

	// Revoke all refresh sessions except current cookie so compromised devices are forced out.
	currentCookieHash := ""
	if raw := c.Cookies(refreshCookieName); raw != "" {
		currentCookieHash = security.HashToken(raw)
	}
	_, _ = e.Pool.Exec(c.Context(), `
		UPDATE sessions SET revoked_at = NOW()
		WHERE user_id = $1 AND revoked_at IS NULL AND refresh_token_hash <> $2
	`, uid, currentCookieHash)

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    uid,
		Action:     "auth.password_changed",
		TargetType: "user",
		TargetID:   uid,
		IPAddress:  c.IP(),
	})
	return c.JSON(fiber.Map{"ok": true})
}
