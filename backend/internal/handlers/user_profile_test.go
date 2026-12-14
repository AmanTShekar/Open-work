package handlers

import (
	"encoding/json"
	"testing"
	"time"
)

func TestNormalizeCustomTag(t *testing.T) {
	if got, err := normalizeCustomTag(" #ab12 "); err != nil || got != "AB12" {
		t.Fatalf("expected AB12, got %q err=%v", got, err)
	}
	if got, err := normalizeCustomTag("rohan77"); err != nil || got != "ROHAN77" {
		t.Fatalf("expected ROHAN77, got %q err=%v", got, err)
	}
	for _, bad := range []string{"", "ab", "a_b12", "TOOLONG12345"} {
		if _, err := normalizeCustomTag(bad); err == nil {
			t.Fatalf("expected error for invalid tag %q", bad)
		}
	}
}

func TestComputeTagQuota(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	old := now.Add(-35 * 24 * time.Hour)
	recent1 := now.Add(-5 * 24 * time.Hour)
	recent2 := now.Add(-1 * 24 * time.Hour)

	raw, _ := json.Marshal([]time.Time{old, recent1})
	active, rem, reset := computeTagQuota(raw, now)
	if len(active) != 1 || rem != 1 || reset != nil {
		t.Fatalf("expected 1 active & 1 remaining, got active=%d rem=%d reset=%v", len(active), rem, reset)
	}

	rawFull, _ := json.Marshal([]time.Time{recent1, recent2})
	_, remFull, resetFull := computeTagQuota(rawFull, now)
	if remFull != 0 || resetFull == nil {
		t.Fatalf("expected 0 remaining & non-nil reset timestamp, got rem=%d reset=%v", remFull, resetFull)
	}
}

func TestProfileValidationHelpers(t *testing.T) {
	if c, ok := validateHexColor("#22d3ee", "#6366f1"); !ok || c != "#22d3ee" {
		t.Fatalf("expected valid hex color, got %q ok=%v", c, ok)
	}
	if _, ok := validateHexColor("not-hex", "#6366f1"); ok {
		t.Fatalf("expected invalid hex color to fail")
	}
	if !validateAvatarBadge("sparkles") || validateAvatarBadge("evil<script>") {
		t.Fatalf("unexpected badge validation behavior")
	}
	if !validateSafeAvatarURL("https://example.com/a.png") || validateSafeAvatarURL("javascript:alert(1)") {
		t.Fatalf("unexpected avatar url validation behavior")
	}
	for _, okStatus := range []string{"online", "idle", "dnd", "offline"} {
		if !validatePresenceStatus(okStatus) {
			t.Fatalf("expected valid status %q", okStatus)
		}
	}
	if validatePresenceStatus("away") {
		t.Fatalf("expected invalid status 'away' to fail")
	}
	if got, err := validateCustomStatusText("  Working on Q4 launch... "); err != nil || got != "Working on Q4 launch..." {
		t.Fatalf("expected trimmed custom status, got %q err=%v", got, err)
	}
	if _, err := validateCustomStatusText(string(make([]rune, 81))); err == nil {
		t.Fatalf("expected >80 rune custom status to fail")
	}
}

func TestPresenceSettingsValidationAndDefaults(t *testing.T) {
	def := decodePresenceSettings([]byte(`{}`), "#06b6d4")
	if def.ActiveColor != "#06b6d4" || def.AwayTimeoutMinutes != 5 || !def.AutoDNDInCall {
		t.Fatalf("unexpected default presence settings: %+v", def)
	}

	validIn := PresenceSettings{
		ThemePreset:          "teams",
		ActiveColor:          "#6264A7",
		InactiveColor:        "#52525b",
		OnlineColor:          "#22c55e",
		IdleColor:            "#eab308",
		DNDColor:             "#dc2626",
		OfflineColor:         "#71717a",
		ActiveRingStyle:      "pulse",
		AwayTimeoutMinutes:   10,
		AwayOnTabHidden:      true,
		AutoDNDInCall:        true,
		AutoDNDCustomText:    "In a Teams-style call",
		WorkHoursEnabled:     true,
		WorkHoursStart:       "09:00",
		WorkHoursEnd:         "17:30",
		WorkDays:             []int{1, 2, 2, 5},
		WorkHoursStatus:      "online",
		OutOfHoursStatus:     "idle",
		OutOfHoursCustomText: "Done for today",
	}
	out, err := validatePresenceSettings(validIn, "#10b981")
	if err != nil {
		t.Fatalf("expected valid presence settings, got err=%v", err)
	}
	if out.ActiveColor != "#6264a7" || len(out.WorkDays) != 3 {
		t.Fatalf("expected normalized hex and deduplicated work days, got %+v", out)
	}

	badRing := validIn
	badRing.ActiveRingStyle = "blink"
	if _, err := validatePresenceSettings(badRing, "#10b981"); err == nil {
		t.Fatalf("expected invalid active_ring_style error")
	}

	badTime := validIn
	badTime.WorkHoursStart = "25:99"
	if _, err := validatePresenceSettings(badTime, "#10b981"); err == nil {
		t.Fatalf("expected invalid HH:MM error")
	}

	if validateStatusSource("auto_call") != "auto_call" || validateStatusSource("weird") != "manual" {
		t.Fatalf("unexpected validateStatusSource normalization")
	}

	futureStr := "2026-12-10T18:00:00Z"
	if ts, err := parseOptionalExpiry(&futureStr, nil, "Deep work"); err != nil || ts == nil {
		t.Fatalf("expected valid RFC3339 expiry, got ts=%v err=%v", ts, err)
	}
	if ts, err := parseOptionalExpiry(&futureStr, nil, ""); err != nil || ts != nil {
		t.Fatalf("expected nil expiry when custom status cleared, got ts=%v err=%v", ts, err)
	}
}

func TestBuildTagCandidatePool(t *testing.T) {
	pool := buildTagCandidatePool("#1", "aman.dev", "Aman Sharma")
	if len(pool) < 5 {
		t.Fatalf("expected at least 5 suggestions, got %d", len(pool))
	}
	seen := map[string]bool{}
	for _, c := range pool {
		if !customTagRe.MatchString(c) {
			t.Fatalf("invalid candidate %q returned", c)
		}
		if c == "1" {
			t.Fatalf("must exclude raw invalid desired string %q", c)
		}
		if seen[c] {
			t.Fatalf("duplicate candidate %q in pool", c)
		}
		seen[c] = true
	}

	longPool := buildTagCandidatePool("SUPERLONGNAME123", "alex", "Alex")
	for _, c := range longPool {
		if !customTagRe.MatchString(c) {
			t.Fatalf("expected capped 4-10 char candidate, got %q", c)
		}
	}
}
