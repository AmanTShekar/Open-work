package security

import (
	"crypto/rand"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
)

func TestPasswordHashAndVerify(t *testing.T) {
	hash, err := HashPassword("Sup3rS3curePass!")
	if err != nil {
		t.Fatalf("HashPassword failed: %v", err)
	}
	ok, err := VerifyPassword("Sup3rS3curePass!", hash)
	if err != nil || !ok {
		t.Fatalf("expected password to verify, got ok=%v err=%v", ok, err)
	}
	ok, err = VerifyPassword("wrong-password", hash)
	if err != nil || ok {
		t.Fatalf("expected wrong password to fail, got ok=%v err=%v", ok, err)
	}
}

func TestAESGCMRoundTrip(t *testing.T) {
	var key [32]byte
	if _, err := rand.Read(key[:]); err != nil {
		t.Fatal(err)
	}
	plaintext := []byte("JBSWY3DPEHPK3PXP")
	encrypted, err := EncryptAESGCM(key, plaintext)
	if err != nil {
		t.Fatalf("EncryptAESGCM failed: %v", err)
	}
	decrypted, err := DecryptAESGCM(key, encrypted)
	if err != nil {
		t.Fatalf("DecryptAESGCM failed: %v", err)
	}
	if string(decrypted) != string(plaintext) {
		t.Fatalf("mismatch: got %q, want %q", decrypted, plaintext)
	}
}

func TestJWTKindIsolation(t *testing.T) {
	secret := []byte("0123456789abcdef0123456789abcdef")
	pending, err := IssuePending2FAToken(secret, "user-123", false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ParseToken(secret, pending, "access"); err == nil {
		t.Fatal("expected pending_2fa token to be rejected as access token")
	}
	claims, err := ParseToken(secret, pending, "pending_2fa")
	if err != nil || claims.UserID != "user-123" {
		t.Fatalf("expected valid pending_2fa claims, got err=%v", err)
	}

	streamTok, err := IssueStreamToken(secret, "user-123", false, "asset-99")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ParseToken(secret, streamTok, "access"); err == nil {
		t.Fatal("expected stream token to be rejected as access token")
	}
	sClaims, err := ParseToken(secret, streamTok, "stream")
	if err != nil || sClaims.AssetID != "asset-99" {
		t.Fatalf("expected valid stream claims with asset-99, got err=%v", err)
	}

	guestTok, err := IssueGuestToken(secret, "share-42", "asset-99")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ParseToken(secret, guestTok, "access"); err == nil {
		t.Fatal("expected guest token to be rejected as access token")
	}
	if _, err := ParseToken(secret, guestTok, "stream"); err == nil {
		t.Fatal("expected guest token to be rejected as stream token")
	}
	gClaims, err := ParseToken(secret, guestTok, "guest")
	if err != nil || gClaims.GuestShareID != "share-42" || gClaims.AssetID != "asset-99" {
		t.Fatalf("expected valid guest claims, got err=%v", err)
	}

	oauthTok, err := IssueOAuthStateToken(secret, "user-123")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ParseToken(secret, oauthTok, "pending_2fa"); err == nil {
		t.Fatal("expected oauth_state token to be rejected as pending_2fa token")
	}
	if _, err := ParseToken(secret, oauthTok, "access"); err == nil {
		t.Fatal("expected oauth_state token to be rejected as access token")
	}
	oClaims, err := ParseToken(secret, oauthTok, "oauth_state")
	if err != nil || oClaims.UserID != "user-123" {
		t.Fatalf("expected valid oauth_state claims, got err=%v", err)
	}
}

func TestUserBlocklistRevocation(t *testing.T) {
	bl := NewUserBlocklist()
	if bl.IsRevoked("u-1") {
		t.Fatal("expected user not to be revoked initially")
	}
	bl.Revoke("u-1", time.Minute)
	if !bl.IsRevoked("u-1") {
		t.Fatal("expected user to be revoked immediately after deactivation")
	}
	bl.Allow("u-1")
	if bl.IsRevoked("u-1") {
		t.Fatal("expected user revocation to clear on reactivation")
	}
}

func TestRateLimiterBlocksOverCapacity(t *testing.T) {
	app := fiber.New()
	rl := NewRateLimiter(2, time.Minute)
	app.Get("/ping", rl.Middleware("test"), func(c *fiber.Ctx) error {
		return c.SendStatus(http.StatusOK)
	})

	for i := 0; i < 2; i++ {
		resp, err := app.Test(httptest.NewRequest(http.MethodGet, "/ping", nil))
		if err != nil || resp.StatusCode != http.StatusOK {
			t.Fatalf("expected 200 within bucket capacity on request %d, got err=%v code=%d", i+1, err, resp.StatusCode)
		}
	}
	resp3, err := app.Test(httptest.NewRequest(http.MethodGet, "/ping", nil))
	if err != nil || resp3.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("expected 429 once rate limit exceeded, got err=%v code=%d", err, resp3.StatusCode)
	}
}
