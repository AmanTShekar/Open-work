package handlers

import (
	"testing"

	"github.com/nexus-collab/backend/internal/security"
)

func TestMatchesAutomationCondition(t *testing.T) {
	ctxData := map[string]string{
		"branch":   "Main",
		"priority": "urgent",
		"status":   "done",
	}

	if !matchesAutomationCondition(nil, ctxData) {
		t.Fatal("empty condition should match all events")
	}
	if !matchesAutomationCondition([]byte(`{"branch":"main"}`), ctxData) {
		t.Fatal("expected case-insensitive branch match")
	}
	if matchesAutomationCondition([]byte(`{"branch":"develop"}`), ctxData) {
		t.Fatal("expected mismatched branch not to match")
	}
	if !matchesAutomationCondition([]byte(`{"priority":"urgent","status":"done"}`), ctxData) {
		t.Fatal("expected multi-field condition match")
	}
}

func TestRenderAutomationTemplate(t *testing.T) {
	out := renderAutomationTemplate("PR #{{pr_number}} merged into {{branch}} by @{{actor}} ({{task_code}})", map[string]string{
		"pr_number": "42",
		"branch":    "main",
		"actor":     "alex",
		"task_code": "ENG-12",
	})
	want := "PR #42 merged into main by @alex (ENG-12)"
	if out != want {
		t.Fatalf("expected %q, got %q", want, out)
	}

	fallback := renderAutomationTemplate("", map[string]string{
		"event": "asset.approved",
		"title": "hero-cut.mp4",
	})
	if fallback != "[Automation] Event asset.approved: hero-cut.mp4" {
		t.Fatalf("unexpected default template output: %q", fallback)
	}
}

func TestGuestTokenIsolationInHandlers(t *testing.T) {
	secret := []byte("0123456789abcdef0123456789abcdef")
	tok, err := security.IssueGuestToken(secret, "share-id-1", "asset-id-9")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := security.ParseToken(secret, tok, "access"); err == nil {
		t.Fatal("guest token must never parse as internal user access token")
	}
	claims, err := security.ParseToken(secret, tok, "guest")
	if err != nil {
		t.Fatalf("expected valid guest token parse: %v", err)
	}
	if claims.GuestShareID != "share-id-1" || claims.AssetID != "asset-id-9" {
		t.Fatalf("unexpected guest token scope claims: %+v", claims)
	}
}
