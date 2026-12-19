package config

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"strconv"
	"strings"
)

// Config holds runtime configuration loaded from environment variables.
type Config struct {
	Port               string
	Env                string
	FrontendOrigin     string
	DatabaseURL        string
	JWTSecret          []byte
	EncryptionKey      [32]byte
	CookieSecure       bool
	S3Endpoint         string
	S3PublicEndpoint   string
	S3Region           string
	S3Bucket           string
	S3AccessKey        string
	S3SecretKey        string
	S3UseIAM           bool
	S3PathStyle        bool
	GoogleClientID     string
	GoogleClientSecret string
	GoogleRedirectURL  string
	LiveKitURL         string
	LiveKitAPIKey      string
	LiveKitAPISecret   string
	GiteaURL           string
	GiteaPublicURL     string
	GiteaAdminToken    string
	GiteaWebhookSecret string
	BackendPublicURL   string
	ResticRepository   string
	ResticPassword     string
	SMTPHost           string
	SMTPPort           string
	SMTPUser           string
	SMTPPass           string
	SMTPFrom           string
}

// SMTPConfigured reports whether transactional SMTP email sending is configured.
func (c *Config) SMTPConfigured() bool {
	return strings.TrimSpace(c.SMTPHost) != "" && strings.TrimSpace(c.SMTPFrom) != ""
}

// Load reads optional local .env files then reads environment variables with safe dev defaults.
func Load() *Config {
	loadDotEnv(".env")
	loadDotEnv("../.env")

	port := getEnv("PORT", "8080")
	env := getEnv("ENV", "development")
	origin := getEnv("FRONTEND_ORIGIN", "http://localhost:3000")
	if origin == "*" {
		origin = "http://localhost:3000"
	}
	dbURL := getEnv("DATABASE_URL", "postgres://nexus:nexus_dev_password@localhost:5432/nexus?sslmode=disable")
	jwtSecret := getEnv("JWT_SECRET", "dev_jwt_secret_change_me_at_least_32_bytes_long")
	encRaw := getEnv("ENCRYPTION_KEY", "0123456789abcdef0123456789abcdef")

	var encKey [32]byte
	if len(encRaw) == 64 {
		if decoded, err := hex.DecodeString(encRaw); err == nil && len(decoded) == 32 {
			copy(encKey[:], decoded)
		} else {
			encKey = sha256.Sum256([]byte(encRaw))
		}
	} else if len(encRaw) == 32 {
		copy(encKey[:], []byte(encRaw))
	} else {
		encKey = sha256.Sum256([]byte(encRaw))
	}

	cookieSecure, _ := strconv.ParseBool(getEnv("COOKIE_SECURE", "false"))

	s3UseIAM, _ := strconv.ParseBool(getEnv("S3_USE_IAM", "false"))
	defaultEndpoint := "http://localhost:9000"
	defaultKey := "minioadmin"
	if s3UseIAM {
		defaultEndpoint = ""
		defaultKey = ""
	}
	s3Endpoint := strings.TrimRight(getEnvExplicit("S3_ENDPOINT", defaultEndpoint), "/")
	s3Public := strings.TrimRight(getEnvExplicit("S3_PUBLIC_ENDPOINT", s3Endpoint), "/")
	s3PathStyle := s3Endpoint != ""
	if raw, ok := os.LookupEnv("S3_PATH_STYLE"); ok && strings.TrimSpace(raw) != "" {
		if parsed, err := strconv.ParseBool(strings.TrimSpace(raw)); err == nil {
			s3PathStyle = parsed
		}
	}

	return &Config{
		Port:               port,
		Env:                env,
		FrontendOrigin:     strings.TrimRight(origin, "/"),
		DatabaseURL:        dbURL,
		JWTSecret:          []byte(jwtSecret),
		EncryptionKey:      encKey,
		CookieSecure:       cookieSecure,
		S3Endpoint:         s3Endpoint,
		S3PublicEndpoint:   s3Public,
		S3Region:           getEnv("S3_REGION", "auto"),
		S3Bucket:           getEnv("S3_BUCKET", "nexus-assets"),
		S3AccessKey:        getEnvExplicit("S3_ACCESS_KEY", defaultKey),
		S3SecretKey:        getEnvExplicit("S3_SECRET_KEY", defaultKey),
		S3UseIAM:           s3UseIAM,
		S3PathStyle:        s3PathStyle,
		GoogleClientID:     getEnv("GOOGLE_CLIENT_ID", ""),
		GoogleClientSecret: getEnv("GOOGLE_CLIENT_SECRET", ""),
		GoogleRedirectURL:  getEnv("GOOGLE_REDIRECT_URL", "http://localhost:8080/api/v1/integrations/gdrive/callback"),
		LiveKitURL:         getEnv("LIVEKIT_URL", "ws://localhost:7880"),
		LiveKitAPIKey:      getEnv("LIVEKIT_API_KEY", "devkey"),
		LiveKitAPISecret:   getEnv("LIVEKIT_API_SECRET", "secret"),
		GiteaURL:           strings.TrimRight(getEnv("GITEA_URL", "http://localhost:3001"), "/"),
		GiteaPublicURL:     strings.TrimRight(getEnv("GITEA_PUBLIC_URL", getEnv("GITEA_URL", "http://localhost:3001")), "/"),
		GiteaAdminToken:    getEnv("GITEA_ADMIN_TOKEN", ""),
		GiteaWebhookSecret: getEnv("GITEA_WEBHOOK_SECRET", "dev_gitea_webhook_secret"),
		BackendPublicURL:   strings.TrimRight(getEnv("BACKEND_PUBLIC_URL", "http://host.docker.internal:8080"), "/"),
		ResticRepository:   getEnv("RESTIC_REPOSITORY", ""),
		ResticPassword:     getEnv("RESTIC_PASSWORD", ""),
		SMTPHost:           getEnv("SMTP_HOST", ""),
		SMTPPort:           getEnv("SMTP_PORT", "587"),
		SMTPUser:           getEnv("SMTP_USERNAME", ""),
		SMTPPass:           getEnv("SMTP_PASSWORD", ""),
		SMTPFrom:           getEnv("SMTP_FROM", ""),
	}
}

func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		idx := strings.IndexByte(line, '=')
		if idx <= 0 {
			continue
		}
		key := strings.TrimSpace(line[:idx])
		val := strings.TrimSpace(line[idx+1:])
		val = strings.Trim(val, `"'`)
		if key != "" && os.Getenv(key) == "" {
			_ = os.Setenv(key, val)
		}
	}
}

func getEnv(key, fallback string) string {
	if val := strings.TrimSpace(os.Getenv(key)); val != "" {
		return val
	}
	return fallback
}

func getEnvExplicit(key, fallback string) string {
	if val, ok := os.LookupEnv(key); ok {
		return strings.TrimSpace(val)
	}
	return fallback
}
