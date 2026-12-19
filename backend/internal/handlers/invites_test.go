package handlers

import (
	"testing"

	"github.com/nexus-collab/backend/internal/config"
)

func TestOrgSlugNormalizationAndHeaderSanitization(t *testing.T) {
	if got := normalizeOrgSlug("Aanandham Studio & Co!", ""); got != "aanandham-studio-co" {
		t.Fatalf("expected sanitized slug, got %q", got)
	}
	if got := normalizeOrgSlug("", "Product HQ"); got != "product-hq" {
		t.Fatalf("expected fallback slug, got %q", got)
	}
	if got := normalizeOrgSlug("!!!", ""); got != "openwork" {
		t.Fatalf("expected openwork fallback, got %q", got)
	}
	if got := sanitizeHeaderVal("alice@example.com\r\nBcc: evil@attacker.com"); got != "alice@example.comBcc: evil@attacker.com" {
		t.Fatalf("expected CRLF stripping, got %q", got)
	}
}

func TestInviteURLAndSMTPConfigCheck(t *testing.T) {
	cfg := &config.Config{FrontendOrigin: "https://openwork.aanandham.in/"}
	env := &Env{Config: cfg}
	if got := env.buildInviteURL("ow-ab12-cd34"); got != "https://openwork.aanandham.in/invite/OW-AB12-CD34" {
		t.Fatalf("unexpected invite url: %q", got)
	}
	if cfg.SMTPConfigured() {
		t.Fatal("expected SMTPConfigured=false without host/from")
	}
	cfg.SMTPHost = "smtp.gmail.com"
	cfg.SMTPFrom = "no-reply@aanandham.in"
	if !cfg.SMTPConfigured() {
		t.Fatal("expected SMTPConfigured=true when host and from are set")
	}
}
