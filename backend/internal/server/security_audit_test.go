package server

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/nexus-collab/backend/internal/config"
	"github.com/nexus-collab/backend/internal/security"
)

func TestPhase6SecurityAuditBoundaries(t *testing.T) {
	cfg := config.Load()
	cfg.GiteaWebhookSecret = "phase6-webhook-secret"
	app := NewApp(cfg, nil, nil, nil, nil)

	// 1. All protected workspace, media, voice, git, automation, and admin routes reject unauthenticated access.
	protectedRoutes := [][2]string{
		{http.MethodGet, "/api/v1/work-groups"},
		{http.MethodGet, "/api/v1/search?q=test"},
		{http.MethodGet, "/api/v1/work-groups/00000000-0000-0000-0000-000000000001/pages"},
		{http.MethodGet, "/api/v1/work-groups/00000000-0000-0000-0000-000000000001/tasks"},
		{http.MethodPost, "/api/v1/work-groups/00000000-0000-0000-0000-000000000001/assets/upload-init"},
		{http.MethodPost, "/api/v1/channels/00000000-0000-0000-0000-000000000001/voice-token"},
		{http.MethodGet, "/api/v1/work-groups/00000000-0000-0000-0000-000000000001/repos"},
		{http.MethodGet, "/api/v1/work-groups/00000000-0000-0000-0000-000000000001/automations"},
		{http.MethodGet, "/api/v1/audit-logs"},
		{http.MethodGet, "/api/v1/audit-logs/system-status"},
	}
	for _, r := range protectedRoutes {
		resp, err := app.Test(httptest.NewRequest(r[0], r[1], nil))
		if err != nil {
			t.Fatalf("%s %s error: %v", r[0], r[1], err)
		}
		if resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("expected 401 on unauthenticated %s %s, got %d", r[0], r[1], resp.StatusCode)
		}
	}

	// 2. Non-access tokens (pending_2fa, stream, guest) cannot access company endpoints.
	pendingTok, _ := security.IssuePending2FAToken(cfg.JWTSecret, "u-1", true)
	streamTok, _ := security.IssueStreamToken(cfg.JWTSecret, "u-1", true, "a-1")
	guestTok, _ := security.IssueGuestToken(cfg.JWTSecret, "s-1", "a-1")
	for _, tok := range []string{pendingTok, streamTok, guestTok} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/work-groups", nil)
		req.Header.Set("Authorization", "Bearer "+tok)
		resp, err := app.Test(req)
		if err != nil {
			t.Fatalf("non-access token check error: %v", err)
		}
		if resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("expected 401 for non-access token kind, got status=%d", resp.StatusCode)
		}
	}

	// 3. Forged/missing HMAC signature on Gitea webhook is rejected cleanly.
	whReq := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/gitea", bytes.NewBufferString(`{"ref":"refs/heads/main"}`))
	whReq.Header.Set("Content-Type", "application/json")
	whReq.Header.Set("X-Gitea-Signature", "deadbeef")
	whResp, err := app.Test(whReq)
	if err != nil {
		t.Fatalf("webhook request error: %v", err)
	}
	if whResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on forged webhook signature, got status=%d", whResp.StatusCode)
	}

	// 4. CORS enforces FrontendOrigin and permits X-Guest-Token for external client portals.
	corsAllowed := httptest.NewRequest(http.MethodOptions, "/api/v1/guest/sample", nil)
	corsAllowed.Header.Set("Origin", cfg.FrontendOrigin)
	corsAllowed.Header.Set("Access-Control-Request-Method", "POST")
	corsAllowed.Header.Set("Access-Control-Request-Headers", "X-Guest-Token,Content-Type")
	cResp, err := app.Test(corsAllowed)
	if err != nil {
		t.Fatal(err)
	}
	if got := cResp.Header.Get("Access-Control-Allow-Origin"); got != cfg.FrontendOrigin {
		t.Fatalf("expected CORS origin %q, got %q", cfg.FrontendOrigin, got)
	}

	corsEvil := httptest.NewRequest(http.MethodOptions, "/api/v1/work-groups", nil)
	corsEvil.Header.Set("Origin", "https://evil.example.com")
	corsEvil.Header.Set("Access-Control-Request-Method", "GET")
	eResp, err := app.Test(corsEvil)
	if err != nil {
		t.Fatal(err)
	}
	if got := eResp.Header.Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("expected evil origin to not be reflected in CORS, got %q", got)
	}

	// 5. Public auth route rate limiter triggers HTTP 429 cleanly after burst.
	hit429 := false
	for i := 0; i < 25; i++ {
		lr := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{}`))
		lr.Header.Set("Content-Type", "application/json")
		resp, err := app.Test(lr)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode == http.StatusTooManyRequests {
			hit429 = true
			break
		}
	}
	if !hit429 {
		t.Fatal("expected auth login rate limiter to enforce HTTP 429")
	}
}
