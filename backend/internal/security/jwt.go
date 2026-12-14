package security

import (
	"errors"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	AccessTokenTTL     = 15 * time.Minute
	RefreshTokenTTL    = 30 * 24 * time.Hour
	Pending2FATokenTTL = 5 * time.Minute
	StreamTokenTTL     = 15 * time.Minute
	GuestTokenTTL      = 30 * time.Minute
)

// Claims defines the JWT payload for authenticated sessions, 2FA challenges, and scoped media/guest tokens.
type Claims struct {
	UserID       string `json:"uid"`
	IsOrgOwner   bool   `json:"owner"`
	TokenKind    string `json:"kind"` // "access", "pending_2fa", "stream", or "guest"
	AssetID      string `json:"aid,omitempty"`
	GuestShareID string `json:"gsid,omitempty"`
	jwt.RegisteredClaims
}

// IssueAccessToken creates a signed 15-minute JWT access token.
func IssueAccessToken(secret []byte, userID string, isOwner bool) (string, error) {
	return issueToken(secret, userID, isOwner, "access", "", "", AccessTokenTTL)
}

// IssuePending2FAToken creates a short-lived token used exclusively to complete a TOTP challenge.
func IssuePending2FAToken(secret []byte, userID string, isOwner bool) (string, error) {
	return issueToken(secret, userID, isOwner, "pending_2fa", "", "", Pending2FATokenTTL)
}

// IssueStreamToken creates a 15-minute token scoped strictly to streaming a single asset in HTML5 media elements.
func IssueStreamToken(secret []byte, userID string, isOwner bool, assetID string) (string, error) {
	return issueToken(secret, userID, isOwner, "stream", assetID, "", StreamTokenTTL)
}

// IssueGuestToken creates a short-lived token scoped strictly to a single external Guest Share link and asset.
func IssueGuestToken(secret []byte, shareID, assetID string) (string, error) {
	return issueToken(secret, "guest:"+shareID, false, "guest", assetID, shareID, GuestTokenTTL)
}

// IssueOAuthStateToken creates a short-lived token dedicated to OAuth CSRF state validation.
func IssueOAuthStateToken(secret []byte, userID string) (string, error) {
	return issueToken(secret, userID, false, "oauth_state", "", "", Pending2FATokenTTL)
}

func issueToken(secret []byte, userID string, isOwner bool, kind, assetID, guestShareID string, ttl time.Duration) (string, error) {
	now := time.Now().UTC()
	claims := Claims{
		UserID:       userID,
		IsOrgOwner:   isOwner,
		TokenKind:    kind,
		AssetID:      assetID,
		GuestShareID: guestShareID,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   userID,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString(secret)
}

// ParseToken verifies signature, expiry, and expected token kind.
func ParseToken(secret []byte, tokenStr, expectedKind string) (*Claims, error) {
	token, err := jwt.ParseWithClaims(tokenStr, &Claims{}, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, errors.New("unexpected signing method")
		}
		return secret, nil
	})
	if err != nil {
		return nil, err
	}
	claims, ok := token.Claims.(*Claims)
	if !ok || !token.Valid {
		return nil, errors.New("invalid token")
	}
	if claims.TokenKind != expectedKind {
		return nil, errors.New("wrong token kind")
	}
	return claims, nil
}
