package handlers

import (
	"context"
	"errors"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexus-collab/backend/internal/config"
	"github.com/nexus-collab/backend/internal/gitclient"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
	"github.com/nexus-collab/backend/internal/storage"
	"github.com/nexus-collab/backend/internal/ws"
)

const refreshCookieName = "nexus_refresh"

// Env bundles shared dependencies injected into HTTP handlers.
type Env struct {
	Pool       *pgxpool.Pool
	Config     *config.Config
	Store      *storage.Store
	Hub        *ws.Hub
	Blocklist  *security.UserBlocklist
	Git        *gitclient.Client
	StateCache *UserStateCache
}

// PresenceSettings stores per-user active/inactive color customisation, Teams-style away detection, and auto-assign rules.
type PresenceSettings struct {
	ThemePreset          string `json:"theme_preset"`
	ActiveColor          string `json:"active_color"`
	InactiveColor        string `json:"inactive_color"`
	OnlineColor          string `json:"online_color"`
	IdleColor            string `json:"idle_color"`
	DNDColor             string `json:"dnd_color"`
	OfflineColor         string `json:"offline_color"`
	ActiveRingStyle      string `json:"active_ring_style"`
	AwayTimeoutMinutes   int    `json:"away_timeout_minutes"`
	AwayOnTabHidden      bool   `json:"away_on_tab_hidden"`
	AutoDNDInCall        bool   `json:"auto_dnd_in_call"`
	AutoDNDCustomText    string `json:"auto_dnd_custom_text"`
	WorkHoursEnabled     bool   `json:"work_hours_enabled"`
	WorkHoursStart       string `json:"work_hours_start"`
	WorkHoursEnd         string `json:"work_hours_end"`
	WorkDays             []int  `json:"work_days"`
	WorkHoursStatus      string `json:"work_hours_status"`
	OutOfHoursStatus     string `json:"out_of_hours_status"`
	OutOfHoursCustomText string `json:"out_of_hours_custom_text"`
}

// UserSummary represents safe public user fields returned by the API.
type UserSummary struct {
	ID                    string           `json:"id"`
	Email                 string           `json:"email"`
	Username              string           `json:"username"`
	DisplayName           string           `json:"display_name"`
	UserTag               string           `json:"user_tag"`
	TagChangesLeft        int              `json:"tag_changes_left"`
	TagNextResetAt        *time.Time       `json:"tag_next_reset_at,omitempty"`
	AvatarURL             string           `json:"avatar_url"`
	Bio                   string           `json:"bio"`
	Pronouns              string           `json:"pronouns"`
	AccentColor           string           `json:"accent_color"`
	BannerColor           string           `json:"banner_color"`
	AvatarBadge           string           `json:"avatar_badge"`
	Status                string           `json:"status"`
	CustomStatus          string           `json:"custom_status"`
	StatusSource          string           `json:"status_source"`
	CustomStatusExpiresAt *time.Time       `json:"custom_status_expires_at,omitempty"`
	PresenceSettings      PresenceSettings `json:"presence_settings"`
	IsOrgOwner            bool             `json:"is_org_owner"`
	IsActive              bool             `json:"is_active"`
	EmailVerified         bool             `json:"email_verified"`
}

func handleRBACErr(c *fiber.Ctx, err error) error {
	if errors.Is(err, rbac.ErrGroupNotFound) {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "work group not found"})
	}
	if errors.Is(err, rbac.ErrForbidden) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}
	return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
}

func (e *Env) issueSessionPair(ctx context.Context, c *fiber.Ctx, userID string, isOwner bool) (accessToken string, err error) {
	rawRefresh, refreshHash, err := security.GenerateToken(32)
	if err != nil {
		return "", err
	}
	expiresAt := time.Now().UTC().Add(security.RefreshTokenTTL)

	if _, err := e.Pool.Exec(ctx, `
		INSERT INTO sessions (user_id, refresh_token_hash, user_agent, ip_address, expires_at)
		VALUES ($1, $2, $3, $4, $5)
	`, userID, refreshHash, c.Get("User-Agent"), c.IP(), expiresAt); err != nil {
		return "", err
	}

	accessToken, err = security.IssueAccessToken(e.Config.JWTSecret, userID, isOwner)
	if err != nil {
		return "", err
	}

	e.setRefreshCookie(c, rawRefresh, expiresAt)
	return accessToken, nil
}

func (e *Env) setRefreshCookie(c *fiber.Ctx, value string, expires time.Time) {
	sameSite := "Lax"
	if e.Config.CookieSecure {
		sameSite = "None"
	}
	c.Cookie(&fiber.Cookie{
		Name:     refreshCookieName,
		Value:    value,
		Expires:  expires,
		HTTPOnly: true,
		Secure:   e.Config.CookieSecure,
		SameSite: sameSite,
		Path:     "/api/v1/auth",
	})
}

func (e *Env) clearRefreshCookie(c *fiber.Ctx) {
	e.setRefreshCookie(c, "", time.Now().Add(-time.Hour))
}
