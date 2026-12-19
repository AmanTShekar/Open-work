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

func TestValidateEmailSyntaxAndSMTPConfig(t *testing.T) {
	valid := []string{"amant.shekar@gmail.com", "Alex+Dev@Aanandham.In"}
	for _, em := range valid {
		got, err := validateEmailSyntax(em)
		if err != nil || got == "" {
			t.Fatalf("expected %q to be valid email, err=%v", em, err)
		}
	}

	invalid := []string{"", "noatsign", "bad@localhost", "a..b@gmail.com", "Alex <alex@a.com>", "user@domain.x"}
	for _, em := range invalid {
		if got, err := validateEmailSyntax(em); err == nil {
			t.Fatalf("expected %q to be rejected, got %q", em, got)
		}
	}

	sc := SMTPConfig{Host: "smtp.gmail.com", Port: "587", From: "aanandham.go <amant.shekar@gmail.com>"}
	if !sc.Configured() {
		t.Fatal("expected SMTPConfig.Configured=true")
	}

	cfg := &config.Config{FrontendOrigin: "https://openwork.aanandham.in/"}
	env := &Env{Config: cfg}
	if got := env.buildInviteURL("ow-ab12-cd34"); got != "https://openwork.aanandham.in/invite/OW-AB12-CD34" {
		t.Fatalf("unexpected invite url: %q", got)
	}
}
