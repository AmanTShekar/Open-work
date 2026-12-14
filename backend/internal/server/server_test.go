package server

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/nexus-collab/backend/internal/config"
	"github.com/nexus-collab/backend/internal/security"
)

func TestSecurityHeadersAndAuthProtection(t *testing.T) {
	cfg := config.Load()
	app := NewApp(cfg, nil, nil, nil, nil)

	// 1. Health returns 503 cleanly when pool is nil + sets security headers.
	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	resp, err := app.Test(req)
	if err != nil {
		t.Fatalf("health request failed: %v", err)
	}
	if resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 with nil pool, got %d", resp.StatusCode)
	}
	if resp.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing X-Content-Type-Options: nosniff header")
	}
	if resp.Header.Get("X-Frame-Options") != "DENY" {
		t.Fatal("missing X-Frame-Options: DENY header")
	}

	// 2. Protected routes reject missing bearer token with 401.
	reqAuth := httptest.NewRequest(http.MethodGet, "/api/v1/work-groups", nil)
	respAuth, err := app.Test(reqAuth)
	if err != nil {
		t.Fatalf("protected request failed: %v", err)
	}
	if respAuth.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without bearer token, got %d", respAuth.StatusCode)
	}

	// 3. Guest token cannot access internal company routes (token kind isolation).
	guestTok, err := security.IssueGuestToken(cfg.JWTSecret, "share-1", "asset-1")
	if err != nil {
		t.Fatal(err)
	}
	reqGuestProtected := httptest.NewRequest(http.MethodGet, "/api/v1/audit-logs/system-status", nil)
	reqGuestProtected.Header.Set("Authorization", "Bearer "+guestTok)
	respGuestProtected, err := app.Test(reqGuestProtected)
	if err != nil {
		t.Fatalf("guest protected request error: %v", err)
	}
	if respGuestProtected.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 when presenting guest token on internal route, got %d", respGuestProtected.StatusCode)
	}

	// 4. Unknown/offline guest share token returns 404 cleanly without panicking.
	reqGuest := httptest.NewRequest(http.MethodGet, "/api/v1/guest/nonexistent_token", nil)
	respGuest, err := app.Test(reqGuest)
	if err != nil {
		t.Fatalf("guest lookup request error: %v", err)
	}
	if respGuest.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown guest token, got %d", respGuest.StatusCode)
	}
}
