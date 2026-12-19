package handlers

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/security"
)

func generateSixDigitOTP() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

// resolveRuntimeSMTP loads encrypted org SMTP config from PostgreSQL first, falling back to environment vars.
func (e *Env) resolveRuntimeSMTP(ctx context.Context) (cfg SMTPConfig, fromDB bool, requireVerify bool) {
	var enc []byte
	err := e.Pool.QueryRow(ctx, `
		SELECT smtp_config_enc, COALESCE(require_email_verification, FALSE)
		FROM organizations
		ORDER BY created_at ASC
		LIMIT 1
	`).Scan(&enc, &requireVerify)
	if err == nil && len(enc) > 0 {
		if plain, derr := security.DecryptAESGCM(e.Config.EncryptionKey, enc); derr == nil {
			var parsed SMTPConfig
			if json.Unmarshal(plain, &parsed) == nil && parsed.Configured() {
				if strings.TrimSpace(parsed.Port) == "" {
					parsed.Port = "587"
				}
				return parsed, true, requireVerify
			}
		}
	}

	envCfg := SMTPConfig{
		Host:     e.Config.SMTPHost,
		Port:     e.Config.SMTPPort,
		Username: e.Config.SMTPUser,
		Password: e.Config.SMTPPass,
		From:     e.Config.SMTPFrom,
	}
	if strings.TrimSpace(envCfg.Port) == "" {
		envCfg.Port = "587"
	}
	return envCfg, false, requireVerify
}

// CheckEmail runs syntax + DNS MX check so signups/invites catch malformed or dead domains immediately.
func (e *Env) CheckEmail(c *fiber.Ctx) error {
	var body struct {
		Email string `json:"email"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	norm, mxValid, reason := checkEmailDeliverable(c.Context(), body.Email)
	return c.JSON(fiber.Map{
		"email":        norm,
		"valid_syntax": norm != "",
		"mx_valid":     mxValid,
		"reason":       reason,
	})
}

// GetMailSettings exposes safe non-secret SMTP mail service config to the Organization Owner.
func (e *Env) GetMailSettings(c *fiber.Ctx) error {
	_, isOwner := security.CurrentUser(c)
	if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only the organization owner can manage mail settings"})
	}
	cfg, fromDB, reqVerify := e.resolveRuntimeSMTP(c.Context())
	source := "none"
	if cfg.Configured() {
		if fromDB {
			source = "database"
		} else {
			source = "env"
		}
	}
	return c.JSON(fiber.Map{
		"configured":                 cfg.Configured(),
		"source":                     source,
		"host":                       cfg.Host,
		"port":                       cfg.Port,
		"username":                   cfg.Username,
		"from":                       cfg.From,
		"has_password":               strings.TrimSpace(cfg.Password) != "",
		"require_email_verification": reqVerify,
	})
}

// UpsertMailSettings saves encrypted SMTP credentials cleanly for invites, verification OTPs, and password resets.
func (e *Env) UpsertMailSettings(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)
	if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only the organization owner can configure mail settings"})
	}

	var body struct {
		Host                     string `json:"host"`
		Port                     string `json:"port"`
		Username                 string `json:"username"`
		Password                 string `json:"password"`
		From                     string `json:"from"`
		Clear                    bool   `json:"clear"`
		RequireEmailVerification *bool  `json:"require_email_verification"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	org, err := e.fetchPrimaryOrganization(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	if org == nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "create the organization before configuring mail settings"})
	}

	if body.Clear {
		if _, err := e.Pool.Exec(c.Context(), `
			UPDATE organizations
			SET smtp_config_enc = NULL,
			    require_email_verification = COALESCE($2, require_email_verification),
			    updated_at = NOW()
			WHERE id = $1
		`, org.ID, body.RequireEmailVerification); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to clear mail settings"})
		}
		return c.JSON(fiber.Map{"ok": true, "configured": e.Config.SMTPConfigured()})
	}

	prevCfg, _, _ := e.resolveRuntimeSMTP(c.Context())
	host := strings.TrimSpace(body.Host)
	port := strings.TrimSpace(body.Port)
	if port == "" {
		port = "587"
	}
	username := strings.TrimSpace(body.Username)
	password := body.Password
	if password == "" {
		password = prevCfg.Password
	}
	from := strings.TrimSpace(body.From)
	if host == "" || from == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "SMTP host and From address are required"})
	}
	if _, ferr := validateEmailSyntax(func() string {
		if idx := strings.IndexByte(from, '<'); idx >= 0 && strings.HasSuffix(from, ">") {
			return strings.TrimSuffix(from[idx+1:], ">")
		}
		return from
	}()); ferr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "From address must contain a valid email"})
	}

	rawJSON, _ := json.Marshal(SMTPConfig{
		Host:     host,
		Port:     port,
		Username: username,
		Password: password,
		From:     from,
	})
	enc, err := security.EncryptAESGCM(e.Config.EncryptionKey, rawJSON)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to encrypt SMTP credentials"})
	}

	if _, err := e.Pool.Exec(c.Context(), `
		UPDATE organizations
		SET smtp_config_enc = $2,
		    require_email_verification = COALESCE($3, require_email_verification),
		    updated_at = NOW()
		WHERE id = $1
	`, org.ID, enc, body.RequireEmailVerification); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to save mail settings"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    actorID,
		Action:     "organization.mail_updated",
		TargetType: "organization",
		TargetID:   org.ID,
		Metadata:   map[string]any{"host": host, "port": port, "from": from},
		IPAddress:  c.IP(),
	})
	return c.JSON(fiber.Map{"ok": true, "configured": true})
}

// TestMailSettings sends a live diagnostic test email using the saved or supplied SMTP settings.
func (e *Env) TestMailSettings(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)
	if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only the organization owner can test mail delivery"})
	}

	var body struct {
		To string `json:"to"`
	}
	_ = c.BodyParser(&body)
	target := strings.TrimSpace(body.To)
	if target == "" {
		_ = e.Pool.QueryRow(c.Context(), `SELECT email FROM users WHERE id = $1`, actorID).Scan(&target)
	}
	cleanTo, mxOk, mxReason := checkEmailDeliverable(c.Context(), target)
	if cleanTo == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": mxReason})
	}

	cfg, _, _ := e.resolveRuntimeSMTP(c.Context())
	if !cfg.Configured() {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "save SMTP Host and From address first"})
	}
	org, _ := e.fetchPrimaryOrganization(c.Context())
	orgName := "OpenWork"
	if org != nil {
		orgName = org.Name
	}

	if err := sendTestEmailWithSMTP(cfg, cleanTo, orgName); err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{
			"sent":     false,
			"mx_valid": mxOk,
			"error":    err.Error(),
		})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    actorID,
		Action:     "organization.mail_tested",
		TargetType: "organization",
		TargetID:   actorID,
		Metadata:   map[string]any{"to": cleanTo},
		IPAddress:  c.IP(),
	})
	return c.JSON(fiber.Map{"sent": true, "to": cleanTo, "mx_valid": mxOk})
}

func (e *Env) createAuthEmailToken(ctx context.Context, userID, email, purpose string, ttl time.Duration) (otpCode, rawToken string, err error) {
	otpCode, err = generateSixDigitOTP()
	if err != nil {
		return "", "", err
	}
	rawToken, tokenHash, err := security.GenerateToken(32)
	if err != nil {
		return "", "", err
	}
	codeHash := security.HashToken(otpCode)
	expiresAt := time.Now().UTC().Add(ttl)

	_, _ = e.Pool.Exec(ctx, `
		UPDATE auth_email_tokens SET used_at = NOW()
		WHERE LOWER(email) = LOWER($1) AND purpose = $2 AND used_at IS NULL
	`, email, purpose)

	var uidPtr *string
	if strings.TrimSpace(userID) != "" {
		uidPtr = &userID
	}
	_, err = e.Pool.Exec(ctx, `
		INSERT INTO auth_email_tokens (user_id, email, purpose, code_hash, token_hash, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6)
	`, uidPtr, strings.ToLower(strings.TrimSpace(email)), purpose, codeHash, tokenHash, expiresAt)
	if err != nil {
		return "", "", err
	}
	return otpCode, rawToken, nil
}

// ForgotPassword issues a 15-minute 6-digit reset OTP + reset link and sends it via the configured SMTP service.
func (e *Env) ForgotPassword(c *fiber.Ctx) error {
	var body struct {
		Identifier string `json:"identifier"`
	}
	if err := c.BodyParser(&body); err != nil || strings.TrimSpace(body.Identifier) == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "email or username is required"})
	}
	ident := strings.ToLower(strings.TrimSpace(body.Identifier))

	cfg, _, _ := e.resolveRuntimeSMTP(c.Context())
	if !cfg.Configured() {
		return c.JSON(fiber.Map{
			"ok":              false,
			"mail_configured": false,
			"message":         "Mail service is not configured yet. Ask your Organization Owner for a password reset link or configure SMTP in Owner Admin.",
		})
	}

	var uid, userEmail, displayName string
	var active bool
	err := e.Pool.QueryRow(c.Context(), `
		SELECT id, email, display_name, is_active
		FROM users WHERE LOWER(email) = $1 OR LOWER(username) = $1
		LIMIT 1
	`, ident).Scan(&uid, &userEmail, &displayName, &active)
	if err == nil && active && userEmail != "" {
		otp, rawTok, terr := e.createAuthEmailToken(c.Context(), uid, userEmail, "password_reset", 15*time.Minute)
		if terr == nil {
			org, _ := e.fetchPrimaryOrganization(c.Context())
			orgName := "OpenWork"
			if org != nil {
				orgName = org.Name
			}
			base := strings.TrimRight(e.Config.FrontendOrigin, "/")
			if base == "" {
				base = "http://localhost:3000"
			}
			resetURL := fmt.Sprintf("%s/reset-password?token=%s&email=%s", base, rawTok, userEmail)
			if serr := sendPasswordResetEmailWithSMTP(cfg, userEmail, orgName, displayName, otp, resetURL); serr == nil {
				_ = audit.Log(c.Context(), e.Pool, audit.Entry{
					ActorID:    uid,
					Action:     "auth.password_reset_requested",
					TargetType: "user",
					TargetID:   uid,
					IPAddress:  c.IP(),
				})
			}
		}
	}

	return c.JSON(fiber.Map{
		"ok":              true,
		"mail_configured": true,
		"message":         "If an active account matches that email or username, a 6-digit reset code and link have been sent.",
	})
}

// ResetPassword validates either a one-time URL token or email + 6-digit OTP code, updates password, and revokes sessions.
func (e *Env) ResetPassword(c *fiber.Ctx) error {
	var body struct {
		Email       string `json:"email"`
		Code        string `json:"code"`
		Token       string `json:"token"`
		NewPassword string `json:"new_password"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}
	newHash, err := security.HashPassword(body.NewPassword)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	rawTok := strings.TrimSpace(body.Token)
	rawCode := strings.TrimSpace(body.Code)
	cleanEmail := strings.ToLower(strings.TrimSpace(body.Email))
	if rawTok == "" && (cleanEmail == "" || rawCode == "") {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "provide reset token or email with 6-digit code"})
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	var tokID, uid, tokEmail, codeHash string
	var attempts int
	var expiresAt time.Time
	var usedAt *time.Time

	if rawTok != "" {
		err = tx.QueryRow(c.Context(), `
			SELECT id, COALESCE(user_id::text, ''), email, code_hash, attempts, expires_at, used_at
			FROM auth_email_tokens
			WHERE token_hash = $1 AND purpose = 'password_reset'
			FOR UPDATE
		`, security.HashToken(rawTok)).Scan(&tokID, &uid, &tokEmail, &codeHash, &attempts, &expiresAt, &usedAt)
	} else {
		err = tx.QueryRow(c.Context(), `
			SELECT id, COALESCE(user_id::text, ''), email, code_hash, attempts, expires_at, used_at
			FROM auth_email_tokens
			WHERE LOWER(email) = $1 AND purpose = 'password_reset' AND used_at IS NULL
			ORDER BY created_at DESC LIMIT 1
			FOR UPDATE
		`, cleanEmail).Scan(&tokID, &uid, &tokEmail, &codeHash, &attempts, &expiresAt, &usedAt)
	}

	if errors.Is(err, pgx.ErrNoRows) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid or expired password reset request"})
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	if usedAt != nil || time.Now().UTC().After(expiresAt) || attempts >= 5 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "reset code expired or exceeded attempts; request a new one"})
	}
	if rawTok == "" && security.HashToken(rawCode) != codeHash {
		_, _ = e.Pool.Exec(c.Context(), `UPDATE auth_email_tokens SET attempts = attempts + 1 WHERE id = $1`, tokID)
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "incorrect 6-digit reset code"})
	}

	if uid == "" {
		_ = tx.QueryRow(c.Context(), `SELECT id FROM users WHERE LOWER(email) = LOWER($1)`, tokEmail).Scan(&uid)
	}
	if uid == "" {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "account not found"})
	}

	if _, err := tx.Exec(c.Context(), `
		UPDATE users
		SET password_hash = $2,
		    email_verified = TRUE,
		    email_verified_at = COALESCE(email_verified_at, NOW()),
		    updated_at = NOW()
		WHERE id = $1
	`, uid, newHash); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to update password"})
	}
	_, _ = tx.Exec(c.Context(), `UPDATE auth_email_tokens SET used_at = NOW() WHERE id = $1`, tokID)
	_, _ = tx.Exec(c.Context(), `UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, uid)

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	if e.Blocklist != nil {
		e.Blocklist.Revoke(uid, security.AccessTokenTTL+time.Minute)
	}
	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    uid,
		Action:     "auth.password_reset",
		TargetType: "user",
		TargetID:   uid,
		IPAddress:  c.IP(),
	})

	return c.JSON(fiber.Map{"reset": true})
}

// SendVerificationEmail sends a 6-digit OTP to the authenticated user's email address.
func (e *Env) SendVerificationEmail(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var email, displayName string
	var verified bool
	if err := e.Pool.QueryRow(c.Context(), `SELECT email, display_name, email_verified FROM users WHERE id = $1`, uid).Scan(&email, &displayName, &verified); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}
	if verified {
		return c.JSON(fiber.Map{"already_verified": true})
	}
	cfg, _, _ := e.resolveRuntimeSMTP(c.Context())
	if !cfg.Configured() {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "mail service is not configured yet"})
	}

	otp, _, err := e.createAuthEmailToken(c.Context(), uid, email, "email_verify", 15*time.Minute)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to generate verification code"})
	}
	org, _ := e.fetchPrimaryOrganization(c.Context())
	orgName := "OpenWork"
	if org != nil {
		orgName = org.Name
	}
	if serr := sendVerificationOTPEmailWithSMTP(cfg, email, orgName, displayName, otp); serr != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": serr.Error()})
	}
	return c.JSON(fiber.Map{"sent": true, "email": email})
}

// ConfirmVerificationEmail marks the authenticated user's inbox as verified using their 6-digit OTP code.
func (e *Env) ConfirmVerificationEmail(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var body struct {
		Code string `json:"code"`
	}
	if err := c.BodyParser(&body); err != nil || strings.TrimSpace(body.Code) == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "6-digit verification code is required"})
	}

	var email string
	if err := e.Pool.QueryRow(c.Context(), `SELECT email FROM users WHERE id = $1`, uid).Scan(&email); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}

	var tokID, codeHash string
	var attempts int
	var expiresAt time.Time
	err := e.Pool.QueryRow(c.Context(), `
		SELECT id, code_hash, attempts, expires_at
		FROM auth_email_tokens
		WHERE LOWER(email) = LOWER($1) AND purpose = 'email_verify' AND used_at IS NULL
		ORDER BY created_at DESC LIMIT 1
	`, email).Scan(&tokID, &codeHash, &attempts, &expiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "no active verification code; request a new one"})
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	if time.Now().UTC().After(expiresAt) || attempts >= 5 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "verification code expired or exceeded attempts"})
	}
	if security.HashToken(strings.TrimSpace(body.Code)) != codeHash {
		_, _ = e.Pool.Exec(c.Context(), `UPDATE auth_email_tokens SET attempts = attempts + 1 WHERE id = $1`, tokID)
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "incorrect verification code"})
	}

	_, _ = e.Pool.Exec(c.Context(), `UPDATE auth_email_tokens SET used_at = NOW() WHERE id = $1`, tokID)
	_, _ = e.Pool.Exec(c.Context(), `UPDATE users SET email_verified = TRUE, email_verified_at = NOW(), updated_at = NOW() WHERE id = $1`, uid)
	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    uid,
		Action:     "auth.email_verified",
		TargetType: "user",
		TargetID:   uid,
		IPAddress:  c.IP(),
	})
	return c.JSON(fiber.Map{"email_verified": true})
}

// AdminCreatePasswordResetLink lets the Organization Owner generate (and optionally email) a 15-min password reset link for any member.
func (e *Env) AdminCreatePasswordResetLink(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)
	if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only organization owner can generate user reset links"})
	}
	targetID := c.Params("userId")
	var email, displayName string
	if err := e.Pool.QueryRow(c.Context(), `SELECT email, display_name FROM users WHERE id = $1`, targetID).Scan(&email, &displayName); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}

	otp, rawTok, err := e.createAuthEmailToken(c.Context(), targetID, email, "password_reset", 15*time.Minute)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create reset token"})
	}

	base := strings.TrimRight(e.Config.FrontendOrigin, "/")
	if base == "" {
		base = "http://localhost:3000"
	}
	resetURL := fmt.Sprintf("%s/reset-password?token=%s&email=%s", base, rawTok, email)

	emailSent := false
	cfg, _, _ := e.resolveRuntimeSMTP(c.Context())
	if cfg.Configured() {
		org, _ := e.fetchPrimaryOrganization(c.Context())
		orgName := "OpenWork"
		if org != nil {
			orgName = org.Name
		}
		if sendPasswordResetEmailWithSMTP(cfg, email, orgName, displayName, otp, resetURL) == nil {
			emailSent = true
		}
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    actorID,
		Action:     "user.password_reset_issued",
		TargetType: "user",
		TargetID:   targetID,
		Metadata:   map[string]any{"email_sent": emailSent},
		IPAddress:  c.IP(),
	})

	return c.JSON(fiber.Map{
		"email":      email,
		"code":       otp,
		"reset_url":  resetURL,
		"email_sent": emailSent,
	})
}
