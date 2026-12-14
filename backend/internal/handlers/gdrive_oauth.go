package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/nexus-collab/backend/internal/security"
)

// GoogleDriveStatus tells the UI whether Google OAuth is configured and whether this user connected Drive.
func (e *Env) GoogleDriveStatus(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	configured := e.Config.GoogleClientID != "" && e.Config.GoogleClientSecret != ""
	var connected bool
	_ = e.Pool.QueryRow(c.Context(), `SELECT EXISTS(SELECT 1 FROM oauth_tokens WHERE user_id = $1 AND provider = 'gdrive')`, uid).Scan(&connected)
	return c.JSON(fiber.Map{
		"oauth_configured": configured,
		"connected":        connected,
	})
}

// GoogleDriveAuthURL returns the OAuth2 consent URL for connecting Google Drive read-only streaming.
func (e *Env) GoogleDriveAuthURL(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	if e.Config.GoogleClientID == "" || e.Config.GoogleClientSecret == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured"})
	}
	state, err := security.IssueOAuthStateToken(e.Config.JWTSecret, uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to sign oauth state"})
	}

	params := url.Values{
		"client_id":     {e.Config.GoogleClientID},
		"redirect_uri":  {e.Config.GoogleRedirectURL},
		"response_type": {"code"},
		"scope":         {"https://www.googleapis.com/auth/drive.readonly"},
		"access_type":   {"offline"},
		"prompt":        {"consent"},
		"state":         {state},
	}
	return c.JSON(fiber.Map{
		"auth_url": "https://accounts.google.com/o/oauth2/v2/auth?" + params.Encode(),
	})
}

// GoogleDriveCallback exchanges the OAuth code and encrypts tokens at rest using AES-256-GCM.
func (e *Env) GoogleDriveCallback(c *fiber.Ctx) error {
	code := c.Query("code")
	state := c.Query("state")
	if code == "" || state == "" {
		return c.Status(fiber.StatusBadRequest).SendString("Missing OAuth code or state")
	}
	claims, err := security.ParseToken(e.Config.JWTSecret, state, "oauth_state")
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).SendString("Expired OAuth state")
	}

	form := url.Values{
		"code":          {code},
		"client_id":     {e.Config.GoogleClientID},
		"client_secret": {e.Config.GoogleClientSecret},
		"redirect_uri":  {e.Config.GoogleRedirectURL},
		"grant_type":    {"authorization_code"},
	}
	resp, err := http.PostForm("https://oauth2.googleapis.com/token", form)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).SendString("Failed to contact Google OAuth")
	}
	defer resp.Body.Close()

	var tok struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    int    `json:"expires_in"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&tok); err != nil || tok.AccessToken == "" {
		return c.Status(fiber.StatusBadRequest).SendString("Failed to parse Google token response")
	}

	accEnc, err := security.EncryptAESGCM(e.Config.EncryptionKey, []byte(tok.AccessToken))
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).SendString("Encryption error")
	}
	var refEnc []byte
	if tok.RefreshToken != "" {
		refEnc, _ = security.EncryptAESGCM(e.Config.EncryptionKey, []byte(tok.RefreshToken))
	}
	expiresAt := time.Now().UTC().Add(time.Duration(tok.ExpiresIn) * time.Second)

	_, err = e.Pool.Exec(c.Context(), `
		INSERT INTO oauth_tokens (user_id, provider, access_token_enc, refresh_token_enc, expires_at)
		VALUES ($1, 'gdrive', $2, $3, $4)
		ON CONFLICT (user_id, provider) DO UPDATE
		SET access_token_enc = EXCLUDED.access_token_enc,
		    refresh_token_enc = CASE WHEN length(EXCLUDED.refresh_token_enc) > 0 THEN EXCLUDED.refresh_token_enc ELSE oauth_tokens.refresh_token_enc END,
		    expires_at = EXCLUDED.expires_at,
		    updated_at = NOW()
	`, claims.UserID, accEnc, refEnc, expiresAt)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).SendString("Failed to store Google Drive token")
	}

	return c.Redirect(fmt.Sprintf("%s?gdrive=connected", strings.TrimRight(e.Config.FrontendOrigin, "/")))
}

// DisconnectGoogleDrive deletes the user's encrypted Google Drive OAuth token.
func (e *Env) DisconnectGoogleDrive(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	_, _ = e.Pool.Exec(c.Context(), `DELETE FROM oauth_tokens WHERE user_id = $1 AND provider = 'gdrive'`, uid)
	return c.JSON(fiber.Map{"disconnected": true})
}

func (e *Env) getGoogleDriveAccessToken(ctx context.Context, userID string) (string, error) {
	var accEnc, refEnc []byte
	var expiresAt *time.Time
	err := e.Pool.QueryRow(ctx, `
		SELECT access_token_enc, refresh_token_enc, expires_at
		FROM oauth_tokens WHERE user_id = $1 AND provider = 'gdrive'
	`, userID).Scan(&accEnc, &refEnc, &expiresAt)
	if err != nil {
		return "", err
	}

	if expiresAt == nil || expiresAt.After(time.Now().UTC().Add(time.Minute)) {
		plain, err := security.DecryptAESGCM(e.Config.EncryptionKey, accEnc)
		if err != nil {
			return "", err
		}
		return string(plain), nil
	}

	if len(refEnc) == 0 || e.Config.GoogleClientID == "" {
		return "", errors.New("google drive token expired")
	}
	refPlain, err := security.DecryptAESGCM(e.Config.EncryptionKey, refEnc)
	if err != nil {
		return "", err
	}

	form := url.Values{
		"client_id":     {e.Config.GoogleClientID},
		"client_secret": {e.Config.GoogleClientSecret},
		"refresh_token": {string(refPlain)},
		"grant_type":    {"refresh_token"},
	}
	resp, err := http.PostForm("https://oauth2.googleapis.com/token", form)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	var tok struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&tok); err != nil || tok.AccessToken == "" {
		return "", errors.New("refresh failed")
	}

	newEnc, err := security.EncryptAESGCM(e.Config.EncryptionKey, []byte(tok.AccessToken))
	if err == nil {
		newExp := time.Now().UTC().Add(time.Duration(tok.ExpiresIn) * time.Second)
		_, _ = e.Pool.Exec(ctx, `
			UPDATE oauth_tokens SET access_token_enc = $2, expires_at = $3, updated_at = NOW()
			WHERE user_id = $1 AND provider = 'gdrive'
		`, userID, newEnc, newExp)
	}
	return tok.AccessToken, nil
}
