package handlers

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/security"
)

const (
	MaxTagChangesPerWindow = 2
	TagChangeWindow        = 30 * 24 * time.Hour

	userSummarySelectCols = `id, email, username, display_name, user_tag, tag_change_history, avatar_url, bio, pronouns, accent_color, banner_color, avatar_badge, status, custom_status, status_source, custom_status_expires_at, presence_settings, is_org_owner, is_active, email_verified`
)

var (
	customTagRe = regexp.MustCompile(`^[A-Z0-9]{4,10}$`)
	hexColorRe  = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	hhmmRe      = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)
	validBadges = map[string]bool{
		"":           true,
		"sparkles":   true,
		"code":       true,
		"shield":     true,
		"palette":    true,
		"terminal":   true,
		"rocket":     true,
		"headphones": true,
		"star":       true,
		"zap":        true,
	}
)

func computeTagQuota(historyRaw []byte, now time.Time) ([]time.Time, int, *time.Time) {
	var rawList []time.Time
	_ = json.Unmarshal(historyRaw, &rawList)
	cutoff := now.Add(-TagChangeWindow)
	active := make([]time.Time, 0, len(rawList))
	var oldestActive *time.Time
	for _, ts := range rawList {
		if ts.After(cutoff) {
			active = append(active, ts)
			if oldestActive == nil || ts.Before(*oldestActive) {
				tCopy := ts
				oldestActive = &tCopy
			}
		}
	}
	remaining := MaxTagChangesPerWindow - len(active)
	if remaining < 0 {
		remaining = 0
	}
	var nextReset *time.Time
	if remaining == 0 && oldestActive != nil {
		t := oldestActive.Add(TagChangeWindow)
		nextReset = &t
	}
	return active, remaining, nextReset
}

func normalizeCustomTag(raw string) (string, error) {
	cleaned := strings.ToUpper(strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(raw), "#")))
	if !customTagRe.MatchString(cleaned) {
		return "", errors.New("special ID must be 4-10 uppercase letters or numbers (e.g. 4821 or ALEX9)")
	}
	return cleaned, nil
}

func validateHexColor(raw, fallback string) (string, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return fallback, true
	}
	if !hexColorRe.MatchString(s) {
		return fallback, false
	}
	return strings.ToLower(s), true
}

func validateAvatarBadge(raw string) bool {
	return validBadges[strings.TrimSpace(strings.ToLower(raw))]
}

func validateSafeAvatarURL(raw string) bool {
	s := strings.TrimSpace(raw)
	if s == "" {
		return true
	}
	if strings.HasPrefix(s, "/") {
		return true
	}
	parsed, err := url.Parse(s)
	return err == nil && (parsed.Scheme == "https" || parsed.Scheme == "http") && parsed.Host != ""
}

func validatePresenceStatus(status string) bool {
	switch status {
	case "online", "idle", "dnd", "offline":
		return true
	default:
		return false
	}
}

func validateCustomStatusText(raw string) (string, error) {
	cs := strings.TrimSpace(raw)
	if len([]rune(cs)) > 80 {
		return "", errors.New("custom_status cannot exceed 80 characters")
	}
	return cs, nil
}

func validateStatusSource(raw string) string {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case "auto_away", "auto_call", "auto_schedule":
		return strings.TrimSpace(strings.ToLower(raw))
	default:
		return "manual"
	}
}

func parseOptionalExpiry(raw *string, cur *time.Time, nextCustomStatus string) (*time.Time, error) {
	if nextCustomStatus == "" {
		return nil, nil
	}
	if raw == nil {
		return cur, nil
	}
	trimmed := strings.TrimSpace(*raw)
	if trimmed == "" {
		return nil, nil
	}
	parsed, err := time.Parse(time.RFC3339, trimmed)
	if err != nil {
		return nil, errors.New("custom_status_expires_at must be an RFC3339 timestamp")
	}
	utc := parsed.UTC()
	return &utc, nil
}

func defaultPresenceSettings(accentColor string) PresenceSettings {
	ac, ok := validateHexColor(accentColor, "#10b981")
	if !ok || ac == "" {
		ac = "#10b981"
	}
	return PresenceSettings{
		ThemePreset:          "openwork",
		ActiveColor:          ac,
		InactiveColor:        "#71717a",
		OnlineColor:          "#10b981",
		IdleColor:            "#f59e0b",
		DNDColor:             "#ef4444",
		OfflineColor:         "#71717a",
		ActiveRingStyle:      "glow",
		AwayTimeoutMinutes:   5,
		AwayOnTabHidden:      false,
		AutoDNDInCall:        true,
		AutoDNDCustomText:    "In a call",
		WorkHoursEnabled:     false,
		WorkHoursStart:       "09:00",
		WorkHoursEnd:         "18:00",
		WorkDays:             []int{1, 2, 3, 4, 5},
		WorkHoursStatus:      "online",
		OutOfHoursStatus:     "offline",
		OutOfHoursCustomText: "Outside work hours",
	}
}

func validatePresenceSettings(in PresenceSettings, fallbackAccent string) (PresenceSettings, error) {
	def := defaultPresenceSettings(fallbackAccent)
	out := in

	preset := strings.TrimSpace(strings.ToLower(out.ThemePreset))
	if preset == "" {
		preset = def.ThemePreset
	}
	if len(preset) > 32 {
		return out, errors.New("theme_preset too long")
	}
	out.ThemePreset = preset

	colorPairs := []struct {
		ptr *string
		def string
		lbl string
	}{
		{&out.ActiveColor, def.ActiveColor, "active_color"},
		{&out.InactiveColor, def.InactiveColor, "inactive_color"},
		{&out.OnlineColor, def.OnlineColor, "online_color"},
		{&out.IdleColor, def.IdleColor, "idle_color"},
		{&out.DNDColor, def.DNDColor, "dnd_color"},
		{&out.OfflineColor, def.OfflineColor, "offline_color"},
	}
	for _, cp := range colorPairs {
		col, ok := validateHexColor(*cp.ptr, cp.def)
		if !ok {
			return out, fmt.Errorf("%s must be a #RRGGBB hex color", cp.lbl)
		}
		*cp.ptr = col
	}

	switch strings.TrimSpace(strings.ToLower(out.ActiveRingStyle)) {
	case "", "glow":
		out.ActiveRingStyle = "glow"
	case "pulse", "solid", "minimal":
		out.ActiveRingStyle = strings.TrimSpace(strings.ToLower(out.ActiveRingStyle))
	default:
		return out, errors.New("active_ring_style must be glow, pulse, solid, or minimal")
	}

	if out.AwayTimeoutMinutes < 0 || out.AwayTimeoutMinutes > 120 {
		return out, errors.New("away_timeout_minutes must be between 0 and 120")
	}

	dndText, err := validateCustomStatusText(out.AutoDNDCustomText)
	if err != nil {
		return out, err
	}
	if dndText == "" {
		dndText = def.AutoDNDCustomText
	}
	out.AutoDNDCustomText = dndText

	oohText, err := validateCustomStatusText(out.OutOfHoursCustomText)
	if err != nil {
		return out, err
	}
	out.OutOfHoursCustomText = oohText

	if strings.TrimSpace(out.WorkHoursStart) == "" {
		out.WorkHoursStart = def.WorkHoursStart
	} else if !hhmmRe.MatchString(strings.TrimSpace(out.WorkHoursStart)) {
		return out, errors.New("work_hours_start must use HH:MM (24-hour) format")
	}
	if strings.TrimSpace(out.WorkHoursEnd) == "" {
		out.WorkHoursEnd = def.WorkHoursEnd
	} else if !hhmmRe.MatchString(strings.TrimSpace(out.WorkHoursEnd)) {
		return out, errors.New("work_hours_end must use HH:MM (24-hour) format")
	}

	switch strings.TrimSpace(strings.ToLower(out.WorkHoursStatus)) {
	case "", "online":
		out.WorkHoursStatus = "online"
	case "dnd":
		out.WorkHoursStatus = "dnd"
	default:
		return out, errors.New("work_hours_status must be online or dnd")
	}

	switch strings.TrimSpace(strings.ToLower(out.OutOfHoursStatus)) {
	case "", "offline":
		out.OutOfHoursStatus = "offline"
	case "idle", "dnd":
		out.OutOfHoursStatus = strings.TrimSpace(strings.ToLower(out.OutOfHoursStatus))
	default:
		return out, errors.New("out_of_hours_status must be idle, dnd, or offline")
	}

	if out.WorkDays == nil {
		out.WorkDays = def.WorkDays
	} else {
		seen := make(map[int]bool, 7)
		cleanedDays := make([]int, 0, 7)
		for _, d := range out.WorkDays {
			if d < 0 || d > 6 {
				return out, errors.New("work_days values must be between 0 and 6")
			}
			if !seen[d] {
				seen[d] = true
				cleanedDays = append(cleanedDays, d)
			}
		}
		out.WorkDays = cleanedDays
	}

	return out, nil
}

func decodePresenceSettings(raw []byte, accentColor string) PresenceSettings {
	def := defaultPresenceSettings(accentColor)
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &def)
	}
	sanitized, err := validatePresenceSettings(def, accentColor)
	if err != nil {
		return defaultPresenceSettings(accentColor)
	}
	return sanitized
}

type queryRower interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func generateUniqueUserTag(ctx context.Context, dbq queryRower) (string, error) {
	for i := 0; i < 30; i++ {
		n, err := rand.Int(rand.Reader, big.NewInt(9000))
		if err != nil {
			return "", err
		}
		candidate := fmt.Sprintf("%04d", 1000+n.Int64())
		var exists bool
		if err := dbq.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE UPPER(user_tag) = UPPER($1))`, candidate).Scan(&exists); err == nil && !exists {
			return candidate, nil
		}
	}
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	for i := 0; i < 20; i++ {
		buf := make([]byte, 6)
		for j := range buf {
			idx, err := rand.Int(rand.Reader, big.NewInt(int64(len(alphabet))))
			if err != nil {
				return "", err
			}
			buf[j] = alphabet[idx.Int64()]
		}
		candidate := string(buf)
		var exists bool
		if err := dbq.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE UPPER(user_tag) = UPPER($1))`, candidate).Scan(&exists); err == nil && !exists {
			return candidate, nil
		}
	}
	return "", errors.New("could not allocate unique user tag")
}

func scanUserSummaryWithHistory(row pgx.Row, extraDest ...any) (UserSummary, []byte, error) {
	var u UserSummary
	var historyRaw []byte
	var presenceRaw []byte
	dest := []any{
		&u.ID, &u.Email, &u.Username, &u.DisplayName, &u.UserTag, &historyRaw,
		&u.AvatarURL, &u.Bio, &u.Pronouns, &u.AccentColor, &u.BannerColor, &u.AvatarBadge,
		&u.Status, &u.CustomStatus, &u.StatusSource, &u.CustomStatusExpiresAt, &presenceRaw,
		&u.IsOrgOwner, &u.IsActive, &u.EmailVerified,
	}
	dest = append(dest, extraDest...)
	if err := row.Scan(dest...); err != nil {
		return u, nil, err
	}
	_, left, resetAt := computeTagQuota(historyRaw, time.Now().UTC())
	u.TagChangesLeft = left
	u.TagNextResetAt = resetAt
	u.StatusSource = validateStatusSource(u.StatusSource)
	u.PresenceSettings = decodePresenceSettings(presenceRaw, u.AccentColor)
	return u, historyRaw, nil
}

func scanUserSummary(row pgx.Row, extraDest ...any) (UserSummary, error) {
	u, _, err := scanUserSummaryWithHistory(row, extraDest...)
	return u, err
}

// ListUsers returns all users in the organization so teammates can search by name, username, or #specialID to DM.
func (e *Env) ListUsers(c *fiber.Ctx) error {
	q := strings.TrimSpace(c.Query("q"))
	var (
		rows pgx.Rows
		err  error
	)
	if q != "" {
		cleanQ := strings.TrimPrefix(strings.TrimPrefix(q, "@"), "#")
		pattern := "%" + cleanQ + "%"
		rows, err = e.Pool.Query(c.Context(), `
			SELECT `+userSummarySelectCols+`
			FROM users
			WHERE username ILIKE $1
			   OR display_name ILIKE $1
			   OR user_tag ILIKE $1
			   OR ('#' || user_tag) ILIKE $1
			   OR (username || '#' || user_tag) ILIKE $1
			ORDER BY is_org_owner DESC, display_name ASC
		`, pattern)
	} else {
		rows, err = e.Pool.Query(c.Context(), `
			SELECT `+userSummarySelectCols+`
			FROM users
			ORDER BY is_org_owner DESC, display_name ASC
		`)
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list users"})
	}
	defer rows.Close()

	users := []UserSummary{}
	for rows.Next() {
		u, err := scanUserSummary(rows)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		users = append(users, u)
	}
	return c.JSON(fiber.Map{"users": users})
}

// CreateUser allows the Organization Owner to directly provision a new company user account with an auto-assigned Discord-style tag.
func (e *Env) CreateUser(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)
	if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only the organization owner can create user accounts directly"})
	}

	var body struct {
		Email       string `json:"email"`
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
		Password    string `json:"password"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	email, emailErr := validateEmailSyntax(body.Email)
	if emailErr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": emailErr.Error()})
	}
	username := strings.ToLower(strings.TrimSpace(body.Username))
	displayName := strings.TrimSpace(body.DisplayName)
	if !usernameRe.MatchString(username) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "valid email and username (3-32 chars) required"})
	}
	if displayName == "" {
		displayName = username
	}

	pwHash, err := security.HashPassword(body.Password)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	userTag, err := generateUniqueUserTag(c.Context(), e.Pool)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to generate special ID"})
	}

	u, err := scanUserSummary(e.Pool.QueryRow(c.Context(), `
		INSERT INTO users (email, username, display_name, user_tag, password_hash, is_org_owner, email_verified, email_verified_at)
		VALUES ($1, $2, $3, $4, $5, FALSE, TRUE, NOW())
		RETURNING `+userSummarySelectCols,
		email, username, displayName, userTag, pwHash))
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "email or username already exists"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create user"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    actorID,
		Action:     "user.created",
		TargetType: "user",
		TargetID:   u.ID,
		Metadata:   map[string]any{"username": u.Username, "email": u.Email, "user_tag": u.UserTag},
		IPAddress:  c.IP(),
	})

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"user": u})
}

// UpdateUserActive lets the Org Owner activate or deactivate a user (and revokes active sessions on deactivation).
func (e *Env) UpdateUserActive(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)
	if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only organization owner can modify user activation"})
	}
	targetID := c.Params("userId")
	if targetID == actorID {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "cannot deactivate yourself"})
	}

	var body struct {
		IsActive bool `json:"is_active"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}

	cmd, err := e.Pool.Exec(c.Context(), `UPDATE users SET is_active = $2, updated_at = NOW() WHERE id = $1`, targetID, body.IsActive)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}
	if !body.IsActive {
		_, _ = e.Pool.Exec(c.Context(), `UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, targetID)
		e.Blocklist.Revoke(targetID, security.AccessTokenTTL+time.Minute)
	} else {
		e.Blocklist.Allow(targetID)
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    actorID,
		Action:     "user.active_changed",
		TargetType: "user",
		TargetID:   targetID,
		Metadata:   map[string]any{"is_active": body.IsActive},
		IPAddress:  c.IP(),
	})
	return c.JSON(fiber.Map{"ok": true, "is_active": body.IsActive})
}

// UpdateMyPresence lets any authenticated user update their online status, custom status text, expiry, and source.
func (e *Env) UpdateMyPresence(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var body struct {
		Status                string  `json:"status"`
		CustomStatus          string  `json:"custom_status"`
		StatusSource          *string `json:"status_source"`
		CustomStatusExpiresAt *string `json:"custom_status_expires_at"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	if !validatePresenceStatus(body.Status) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "status must be online, idle, dnd, or offline"})
	}
	cs, err := validateCustomStatusText(body.CustomStatus)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	src := "manual"
	if body.StatusSource != nil {
		src = validateStatusSource(*body.StatusSource)
	}
	expiresAt, err := parseOptionalExpiry(body.CustomStatusExpiresAt, nil, cs)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	updated, err := scanUserSummary(e.Pool.QueryRow(c.Context(), `
		UPDATE users
		SET status = $2,
		    custom_status = $3,
		    status_source = $4,
		    custom_status_expires_at = CASE WHEN $5::boolean THEN $6::timestamptz ELSE custom_status_expires_at END,
		    updated_at = NOW()
		WHERE id = $1
		RETURNING `+userSummarySelectCols,
		uid, body.Status, cs, src, cs == "" || body.CustomStatusExpiresAt != nil, expiresAt))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to update status"})
	}
	if e.Hub != nil {
		e.Hub.BroadcastAll("user.profile_updated", updated)
	}
	return c.JSON(fiber.Map{"status": updated.Status, "custom_status": updated.CustomStatus, "user": updated})
}

func sanitizeAlnumUpper(raw string) string {
	cleaned := strings.ToUpper(strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(raw), "#")))
	var b strings.Builder
	b.Grow(len(cleaned))
	for _, r := range cleaned {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func truncateAlnumPrefix(s string, maxLen int) string {
	if maxLen <= 0 || s == "" {
		return ""
	}
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen]
}

// buildTagCandidatePool produces valid 4-10 char uppercase [A-Z0-9] tag candidates tailored to the user.
func buildTagCandidatePool(desired, username, displayName string) []string {
	desiredClean := sanitizeAlnumUpper(desired)
	userClean := sanitizeAlnumUpper(username)
	nameClean := sanitizeAlnumUpper(displayName)

	base := desiredClean
	if len(base) < 2 {
		if len(userClean) >= 2 {
			base = userClean
		} else if len(nameClean) >= 2 {
			base = nameClean
		} else {
			base = "WORK"
		}
	}

	seen := map[string]bool{}
	if desiredClean != "" {
		seen[desiredClean] = true
	}
	candidates := make([]string, 0, 24)
	add := func(cand string) {
		cand = sanitizeAlnumUpper(cand)
		if !customTagRe.MatchString(cand) || seen[cand] {
			return
		}
		seen[cand] = true
		candidates = append(candidates, cand)
	}

	if len(desiredClean) >= 1 && len(desiredClean) < 4 {
		add(desiredClean + "001")
		add(desiredClean + "007")
		add(desiredClean + "420")
		if len(userClean) >= 3 {
			add(truncateAlnumPrefix(userClean, 6) + desiredClean)
		}
	}

	for _, suffix := range []string{"01", "07", "24", "88", "99", "X1", "PRO"} {
		prefixLen := 10 - len(suffix)
		add(truncateAlnumPrefix(base, prefixLen) + suffix)
		if len(userClean) >= 2 && base != userClean {
			add(truncateAlnumPrefix(userClean, prefixLen) + suffix)
		}
	}

	for i := 0; i < 12; i++ {
		n, err := rand.Int(rand.Reader, big.NewInt(9000))
		if err == nil {
			add(fmt.Sprintf("%04d", 1000+n.Int64()))
		}
		if len(userClean) >= 2 && err == nil {
			add(truncateAlnumPrefix(userClean, 5) + fmt.Sprintf("%02d", 10+(n.Int64()%90)))
		}
	}

	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	for i := 0; i < 6; i++ {
		buf := make([]byte, 5)
		ok := true
		for j := range buf {
			n, err := rand.Int(rand.Reader, big.NewInt(int64(len(alphabet))))
			if err != nil {
				ok = false
				break
			}
			buf[j] = alphabet[n.Int64()]
		}
		if ok {
			add(string(buf))
		}
	}

	return candidates
}

// CheckUserTagAvailability validates #specialID format, reports live availability, and returns guaranteed-unique suggestions.
func (e *Env) CheckUserTagAvailability(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var curTag, username, displayName string
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT user_tag, username, display_name
		FROM users
		WHERE id = $1
	`, uid).Scan(&curTag, &username, &displayName); err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "user not found"})
	}

	cleaned := sanitizeAlnumUpper(c.Query("tag"))
	valid := customTagRe.MatchString(cleaned)
	isCurrent := valid && strings.EqualFold(cleaned, curTag)

	available := false
	reason := ""
	if cleaned == "" {
		reason = "Enter 4-10 letters or numbers (e.g. 4821 or AMAN9)"
	} else if !valid {
		if len(cleaned) < 4 {
			plural := "s"
			if 4-len(cleaned) == 1 {
				plural = ""
			}
			reason = fmt.Sprintf("Need %d more character%s (4-10 A-Z or 0-9)", 4-len(cleaned), plural)
		} else {
			reason = "Special ID cannot exceed 10 letters or numbers"
		}
	} else if isCurrent {
		available = true
		reason = "Your current Special ID"
	} else {
		var taken bool
		if err := e.Pool.QueryRow(c.Context(), `
			SELECT EXISTS(SELECT 1 FROM users WHERE UPPER(user_tag) = UPPER($1) AND id <> $2)
		`, cleaned, uid).Scan(&taken); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to check availability"})
		}
		if taken {
			available = false
			reason = fmt.Sprintf("#%s is already taken by another teammate", cleaned)
		} else {
			available = true
			reason = fmt.Sprintf("#%s is available and unique to you", cleaned)
		}
	}

	pool := buildTagCandidatePool(cleaned, username, displayName)
	takenSet := map[string]bool{strings.ToUpper(curTag): true}
	if len(pool) > 0 {
		if rows, err := e.Pool.Query(c.Context(), `
			SELECT UPPER(user_tag) FROM users WHERE UPPER(user_tag) = ANY($1)
		`, pool); err == nil {
			for rows.Next() {
				var existing string
				if rows.Scan(&existing) == nil {
					takenSet[existing] = true
				}
			}
			rows.Close()
		}
	}

	suggestions := make([]string, 0, 5)
	for _, cand := range pool {
		if !takenSet[strings.ToUpper(cand)] {
			suggestions = append(suggestions, cand)
			if len(suggestions) >= 5 {
				break
			}
		}
	}

	return c.JSON(fiber.Map{
		"tag":         cleaned,
		"valid":       valid,
		"available":   available,
		"is_current":  isCurrent,
		"reason":      reason,
		"suggestions": suggestions,
	})
}

// UpdateMyProfile customizes a user's Discord-style special ID (subject to a 30-day rolling limit), profile appearance, and presence rules.
func (e *Env) UpdateMyProfile(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)

	var body struct {
		DisplayName           *string           `json:"display_name"`
		UserTag               *string           `json:"user_tag"`
		Bio                   *string           `json:"bio"`
		Pronouns              *string           `json:"pronouns"`
		AccentColor           *string           `json:"accent_color"`
		BannerColor           *string           `json:"banner_color"`
		AvatarBadge           *string           `json:"avatar_badge"`
		AvatarURL             *string           `json:"avatar_url"`
		Status                *string           `json:"status"`
		CustomStatus          *string           `json:"custom_status"`
		StatusSource          *string           `json:"status_source"`
		CustomStatusExpiresAt *string           `json:"custom_status_expires_at"`
		PresenceSettings      *PresenceSettings `json:"presence_settings"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	cur, historyRaw, err := scanUserSummaryWithHistory(tx.QueryRow(c.Context(), `
		SELECT `+userSummarySelectCols+` FROM users WHERE id = $1 FOR UPDATE
	`, uid))
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}

	nextDisplayName := cur.DisplayName
	if body.DisplayName != nil {
		d := strings.TrimSpace(*body.DisplayName)
		if d == "" || len([]rune(d)) > 48 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "display_name must be 1-48 characters"})
		}
		nextDisplayName = d
	}

	nextBio := cur.Bio
	if body.Bio != nil {
		b := strings.TrimSpace(*body.Bio)
		if len([]rune(b)) > 240 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "bio cannot exceed 240 characters"})
		}
		nextBio = b
	}

	nextPronouns := cur.Pronouns
	if body.Pronouns != nil {
		p := strings.TrimSpace(*body.Pronouns)
		if len([]rune(p)) > 48 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "title/pronouns cannot exceed 48 characters"})
		}
		nextPronouns = p
	}

	nextAccent := cur.AccentColor
	if body.AccentColor != nil {
		col, ok := validateHexColor(*body.AccentColor, "#6366f1")
		if !ok {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "accent_color must be a #RRGGBB hex color"})
		}
		nextAccent = col
	}

	nextBanner := cur.BannerColor
	if body.BannerColor != nil {
		col, ok := validateHexColor(*body.BannerColor, "#1e1b4b")
		if !ok {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "banner_color must be a #RRGGBB hex color"})
		}
		nextBanner = col
	}

	nextBadge := cur.AvatarBadge
	if body.AvatarBadge != nil {
		b := strings.TrimSpace(strings.ToLower(*body.AvatarBadge))
		if !validateAvatarBadge(b) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "unsupported avatar badge"})
		}
		nextBadge = b
	}

	nextAvatarURL := cur.AvatarURL
	if body.AvatarURL != nil {
		uURL := strings.TrimSpace(*body.AvatarURL)
		if !validateSafeAvatarURL(uURL) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "avatar_url must be empty or a valid http/https/relative URL"})
		}
		nextAvatarURL = uURL
	}

	nextStatus := cur.Status
	if body.Status != nil {
		if !validatePresenceStatus(*body.Status) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "status must be online, idle, dnd, or offline"})
		}
		nextStatus = *body.Status
	}

	nextCustomStatus := cur.CustomStatus
	if body.CustomStatus != nil {
		cs, err := validateCustomStatusText(*body.CustomStatus)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
		}
		nextCustomStatus = cs
	}

	now := time.Now().UTC()
	activeHistory, remaining, resetAt := computeTagQuota(historyRaw, now)
	nextTag := cur.UserTag
	tagChanged := false
	if body.UserTag != nil {
		candidate, err := normalizeCustomTag(*body.UserTag)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
		}
		if !strings.EqualFold(candidate, cur.UserTag) {
			if remaining <= 0 {
				msg := fmt.Sprintf("Special ID edit limit reached (%d changes per 30 days)", MaxTagChangesPerWindow)
				if resetAt != nil {
					msg += fmt.Sprintf(" — next edit opens %s", resetAt.Format("Jan 2, 2006"))
				}
				return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{"error": msg})
			}
			var taken bool
			if err := tx.QueryRow(c.Context(), `
				SELECT EXISTS(SELECT 1 FROM users WHERE UPPER(user_tag) = UPPER($1) AND id <> $2)
			`, candidate, uid).Scan(&taken); err == nil && taken {
				return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": fmt.Sprintf("special ID #%s is already claimed by someone else", candidate)})
			}
			nextTag = candidate
			activeHistory = append(activeHistory, now)
			tagChanged = true
		}
	}

	nextSource := cur.StatusSource
	if body.StatusSource != nil {
		nextSource = validateStatusSource(*body.StatusSource)
	} else if body.Status != nil {
		nextSource = "manual"
	}

	nextExpires, err := parseOptionalExpiry(body.CustomStatusExpiresAt, cur.CustomStatusExpiresAt, nextCustomStatus)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	nextPresence := cur.PresenceSettings
	if body.PresenceSettings != nil {
		validated, err := validatePresenceSettings(*body.PresenceSettings, nextAccent)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
		}
		nextPresence = validated
	}
	nextPresenceJSON, _ := json.Marshal(nextPresence)

	nextHistoryJSON, _ := json.Marshal(activeHistory)
	updated, err := scanUserSummary(tx.QueryRow(c.Context(), `
		UPDATE users
		SET display_name = $2,
		    user_tag = $3,
		    tag_change_history = $4::jsonb,
		    avatar_url = $5,
		    bio = $6,
		    pronouns = $7,
		    accent_color = $8,
		    banner_color = $9,
		    avatar_badge = $10,
		    status = $11,
		    custom_status = $12,
		    status_source = $13,
		    custom_status_expires_at = $14,
		    presence_settings = $15::jsonb,
		    updated_at = NOW()
		WHERE id = $1
		RETURNING `+userSummarySelectCols,
		uid, nextDisplayName, nextTag, nextHistoryJSON, nextAvatarURL, nextBio, nextPronouns,
		nextAccent, nextBanner, nextBadge, nextStatus, nextCustomStatus,
		nextSource, nextExpires, nextPresenceJSON))
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "special ID is already in use"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to update profile"})
	}

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	if tagChanged {
		_ = audit.Log(c.Context(), e.Pool, audit.Entry{
			ActorID:    uid,
			Action:     "user.tag_changed",
			TargetType: "user",
			TargetID:   uid,
			Metadata:   map[string]any{"old_tag": cur.UserTag, "new_tag": updated.UserTag, "remaining": updated.TagChangesLeft},
			IPAddress:  c.IP(),
		})
	}

	if e.Hub != nil {
		e.Hub.BroadcastAll("user.profile_updated", updated)
	}

	return c.JSON(fiber.Map{"user": updated})
}
