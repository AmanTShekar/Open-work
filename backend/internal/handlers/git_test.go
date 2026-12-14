package handlers

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"reflect"
	"testing"

	"github.com/nexus-collab/backend/internal/rbac"
)

func TestVerifyGiteaSignature(t *testing.T) {
	secret := "super_secret_hook"
	payload := []byte(`{"ref":"refs/heads/main","after":"abc123"}`)

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(payload)
	sig := hex.EncodeToString(mac.Sum(nil))

	if !VerifyGiteaSignature(secret, sig, payload) {
		t.Fatal("expected valid HMAC signature to verify")
	}
	if !VerifyGiteaSignature(secret, "sha256="+sig, payload) {
		t.Fatal("expected sha256= prefixed HMAC signature to verify")
	}
	if VerifyGiteaSignature(secret, sig, []byte(`{"tampered":true}`)) {
		t.Fatal("expected tampered payload to fail signature check")
	}
	if VerifyGiteaSignature(secret, "deadbeef", payload) {
		t.Fatal("expected invalid signature to fail")
	}
}

func TestExtractTaskCodes(t *testing.T) {
	got := ExtractTaskCodes("feat: add auth (#ENG-12) and fixes cre-4 and ENG-12")
	want := []string{"ENG-12", "CRE-4"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ExtractTaskCodes got %v, want %v", got, want)
	}
}

func TestResolveEffectiveGitPermission(t *testing.T) {
	if p := ResolveEffectiveGitPermission(rbac.PermViewGroup, "", false); p != "" {
		t.Fatalf("expected empty git permission without git flags, got %q", p)
	}
	if p := ResolveEffectiveGitPermission(rbac.PermGitRead, "", false); p != "read" {
		t.Fatalf("expected read, got %q", p)
	}
	if p := ResolveEffectiveGitPermission(rbac.PermGitRead, "write", false); p != "write" {
		t.Fatalf("expected explicit write override to elevate read role, got %q", p)
	}
	if p := ResolveEffectiveGitPermission(0, "read", true); p != "maintain" {
		t.Fatalf("expected OrgOwner to resolve to maintain, got %q", p)
	}
}
