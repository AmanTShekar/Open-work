package security

import (
	"fmt"
	"strings"

	"github.com/pquerna/otp/totp"
)

const totpIssuer = "NexusWorkspace"

// GenerateTOTP creates a new TOTP secret and otpauth provisioning URL for authenticator apps.
func GenerateTOTP(accountEmail string) (secret string, otpauthURL string, err error) {
	key, err := totp.Generate(totp.GenerateOpts{
		Issuer:      totpIssuer,
		AccountName: accountEmail,
	})
	if err != nil {
		return "", "", fmt.Errorf("generate totp key: %w", err)
	}
	return key.Secret(), key.URL(), nil
}

// VerifyTOTP checks a 6-digit TOTP code against a base32 secret.
func VerifyTOTP(code, secret string) bool {
	return totp.Validate(strings.TrimSpace(code), secret)
}

// GenerateRecoveryCodes creates 8 human-readable backup recovery codes and their SHA-256 hashes.
func GenerateRecoveryCodes() (plaintext []string, hashes []string, err error) {
	plaintext = make([]string, 0, 8)
	hashes = make([]string, 0, 8)
	for i := 0; i < 8; i++ {
		raw, _, err := GenerateToken(6)
		if err != nil {
			return nil, nil, err
		}
		code := strings.ToUpper(raw[:8])
		plaintext = append(plaintext, code)
		hashes = append(hashes, HashToken(code))
	}
	return plaintext, hashes, nil
}
