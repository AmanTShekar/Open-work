package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoadDotEnvAndOriginGuard(t *testing.T) {
	dir := t.TempDir()
	envPath := filepath.Join(dir, ".env")
	err := os.WriteFile(envPath, []byte("# comment\nTEST_NEXUS_PORT=9090\nTEST_NEXUS_QUOTED=\"hello_world\"\n"), 0600)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("TEST_NEXUS_PORT", "")
	t.Setenv("TEST_NEXUS_QUOTED", "")

	loadDotEnv(envPath)
	if got := os.Getenv("TEST_NEXUS_PORT"); got != "9090" {
		t.Fatalf("expected 9090, got %q", got)
	}
	if got := os.Getenv("TEST_NEXUS_QUOTED"); got != "hello_world" {
		t.Fatalf("expected hello_world, got %q", got)
	}

	t.Setenv("FRONTEND_ORIGIN", "*")
	cfg := Load()
	if cfg.FrontendOrigin == "*" {
		t.Fatal("expected wildcard origin to be rejected for credentialed CORS")
	}

	t.Setenv("S3_USE_IAM", "true")
	t.Setenv("S3_ENDPOINT", "")
	t.Setenv("S3_PUBLIC_ENDPOINT", "")
	t.Setenv("S3_ACCESS_KEY", "")
	t.Setenv("S3_SECRET_KEY", "")
	t.Setenv("S3_REGION", "ap-south-1")
	t.Setenv("S3_BUCKET", "openwork-prod-media")
	iamCfg := Load()
	if !iamCfg.S3UseIAM || iamCfg.S3Endpoint != "" || iamCfg.S3AccessKey != "" || iamCfg.S3PathStyle {
		t.Fatalf("expected IAM mode without MinIO fallbacks, got %+v", iamCfg)
	}
}
