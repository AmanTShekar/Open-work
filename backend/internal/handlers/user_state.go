package handlers

import (
	"encoding/json"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/nexus-collab/backend/internal/security"
)

// UserWorkspaceState stores the user's fast Redis-style last-visited view and default landing preference.
type UserWorkspaceState struct {
	LastGroupID    *string         `json:"last_group_id"`
	LastTab        string          `json:"last_tab"`
	LastChannelID  *string         `json:"last_channel_id"`
	LastPageID     *string         `json:"last_page_id"`
	StartupMode    string          `json:"startup_mode"`
	ChannelByGroup json.RawMessage `json:"channel_by_group"`
	UpdatedAt      time.Time       `json:"updated_at"`
}

type cachedUserState struct {
	state     UserWorkspaceState
	expiresAt time.Time
}

// UserStateCache provides an in-memory key-value cache backed by PostgreSQL for sub-millisecond reads.
type UserStateCache struct {
	mu      sync.RWMutex
	entries map[string]cachedUserState
	ttl     time.Duration
}

// NewUserStateCache constructs a thread-safe hot cache with the given entry TTL.
func NewUserStateCache(ttl time.Duration) *UserStateCache {
	if ttl <= 0 {
		ttl = 15 * time.Minute
	}
	return &UserStateCache{
		entries: make(map[string]cachedUserState),
		ttl:     ttl,
	}
}

func (c *UserStateCache) Get(userID string) (UserWorkspaceState, bool) {
	c.mu.RLock()
	entry, ok := c.entries[userID]
	c.mu.RUnlock()
	if !ok || time.Now().After(entry.expiresAt) {
		return UserWorkspaceState{}, false
	}
	return entry.state, true
}

func (c *UserStateCache) Set(userID string, state UserWorkspaceState) {
	c.mu.Lock()
	c.entries[userID] = cachedUserState{
		state:     state,
		expiresAt: time.Now().Add(c.ttl),
	}
	c.mu.Unlock()
}

var fallbackStateCache = NewUserStateCache(15 * time.Minute)

func (e *Env) ensureStateCache() *UserStateCache {
	if e.StateCache != nil {
		return e.StateCache
	}
	return fallbackStateCache
}

func normalizeWorkspaceTab(tab string) string {
	switch strings.TrimSpace(strings.ToLower(tab)) {
	case "chat", "dm", "doc", "tasks", "jira", "media", "git", "automations", "roles", "trash", "admin":
		return strings.TrimSpace(strings.ToLower(tab))
	default:
		return "chat"
	}
}

func normalizeStartupMode(mode string) string {
	switch strings.TrimSpace(strings.ToLower(mode)) {
	case "public_chat":
		return "public_chat"
	default:
		return "last_visited"
	}
}

func defaultUserWorkspaceState() UserWorkspaceState {
	return UserWorkspaceState{
		LastTab:        "chat",
		StartupMode:    "last_visited",
		ChannelByGroup: json.RawMessage("{}"),
		UpdatedAt:      time.Now().UTC(),
	}
}

// GetWorkspaceState returns the authenticated user's cached/persisted workspace state (defaulting to public chat).
func (e *Env) GetWorkspaceState(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	cache := e.ensureStateCache()
	if cached, ok := cache.Get(uid); ok {
		return c.JSON(fiber.Map{"state": cached, "cache": "hit"})
	}

	st := defaultUserWorkspaceState()
	err := e.Pool.QueryRow(c.Context(), `
		SELECT last_group_id, last_tab, last_channel_id, last_page_id, startup_mode, extra_json, updated_at
		FROM user_workspace_state
		WHERE user_id = $1
	`, uid).Scan(
		&st.LastGroupID, &st.LastTab, &st.LastChannelID, &st.LastPageID, &st.StartupMode, &st.ChannelByGroup, &st.UpdatedAt,
	)
	if err != nil {
		// No row saved yet: return clean public-chat default and warm cache.
		cache.Set(uid, st)
		return c.JSON(fiber.Map{"state": st, "cache": "default"})
	}

	st.LastTab = normalizeWorkspaceTab(st.LastTab)
	st.StartupMode = normalizeStartupMode(st.StartupMode)
	if len(st.ChannelByGroup) == 0 {
		st.ChannelByGroup = json.RawMessage("{}")
	}
	cache.Set(uid, st)
	return c.JSON(fiber.Map{"state": st, "cache": "miss"})
}

// SaveWorkspaceState updates the user's last-visited group/tab/channel/page in cache and PostgreSQL.
func (e *Env) SaveWorkspaceState(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var body struct {
		LastGroupID    *string         `json:"last_group_id"`
		LastTab        string          `json:"last_tab"`
		LastChannelID  *string         `json:"last_channel_id"`
		LastPageID     *string         `json:"last_page_id"`
		StartupMode    string          `json:"startup_mode"`
		ChannelByGroup json.RawMessage `json:"channel_by_group"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	normalizeOptionalUUIDs(&body.LastGroupID, &body.LastChannelID, &body.LastPageID)

	tab := normalizeWorkspaceTab(body.LastTab)
	mode := normalizeStartupMode(body.StartupMode)
	extra := body.ChannelByGroup
	if len(extra) == 0 || !json.Valid(extra) {
		extra = json.RawMessage("{}")
	}

	var st UserWorkspaceState
	err := e.Pool.QueryRow(c.Context(), `
		INSERT INTO user_workspace_state (user_id, last_group_id, last_tab, last_channel_id, last_page_id, startup_mode, extra_json, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
		ON CONFLICT (user_id) DO UPDATE
		SET last_group_id   = COALESCE($2, user_workspace_state.last_group_id),
		    last_tab        = $3,
		    last_channel_id = COALESCE($4, user_workspace_state.last_channel_id),
		    last_page_id    = COALESCE($5, user_workspace_state.last_page_id),
		    startup_mode    = $6,
		    extra_json      = CASE WHEN $7::text = '{}' THEN user_workspace_state.extra_json ELSE $7::jsonb END,
		    updated_at      = NOW()
		RETURNING last_group_id, last_tab, last_channel_id, last_page_id, startup_mode, extra_json, updated_at
	`, uid, body.LastGroupID, tab, body.LastChannelID, body.LastPageID, mode, extra).Scan(
		&st.LastGroupID, &st.LastTab, &st.LastChannelID, &st.LastPageID, &st.StartupMode, &st.ChannelByGroup, &st.UpdatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to save workspace state"})
	}

	cache := e.ensureStateCache()
	cache.Set(uid, st)
	return c.JSON(fiber.Map{"state": st})
}
