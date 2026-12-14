package handlers

import (
	"testing"

	"github.com/golang-jwt/jwt/v5"
)

func TestGenerateLiveKitToken(t *testing.T) {
	tok, err := GenerateLiveKitToken("devkey", "secret", "nexus-ch-123", "user-1", "Alex", true)
	if err != nil {
		t.Fatalf("GenerateLiveKitToken failed: %v", err)
	}

	parsed, err := jwt.ParseWithClaims(tok, &LiveKitClaims{}, func(t *jwt.Token) (any, error) {
		return []byte("secret"), nil
	})
	if err != nil || !parsed.Valid {
		t.Fatalf("expected valid LiveKit JWT, got err=%v", err)
	}
	claims := parsed.Claims.(*LiveKitClaims)
	if claims.Issuer != "devkey" || claims.Subject != "user-1" || claims.Video.Room != "nexus-ch-123" || !claims.Video.RoomJoin {
		t.Fatalf("unexpected LiveKit claims: %+v", claims)
	}
	if len(claims.Video.CanPublishSources) != 4 {
		t.Fatalf("expected 4 publish sources (mic, cam, screen, screen_audio), got %v", claims.Video.CanPublishSources)
	}

	audioOnlyTok, err := GenerateLiveKitToken("devkey", "secret", "nexus-ch-123", "user-2", "Sam", false)
	if err != nil {
		t.Fatal(err)
	}
	parsedAudio, _ := jwt.ParseWithClaims(audioOnlyTok, &LiveKitClaims{}, func(t *jwt.Token) (any, error) {
		return []byte("secret"), nil
	})
	audioClaims := parsedAudio.Claims.(*LiveKitClaims)
	if len(audioClaims.Video.CanPublishSources) != 1 || audioClaims.Video.CanPublishSources[0] != "microphone" {
		t.Fatalf("expected microphone-only grant, got %v", audioClaims.Video.CanPublishSources)
	}
}
