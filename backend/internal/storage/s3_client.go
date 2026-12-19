package storage

import (
	"context"
	"log"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/nexus-collab/backend/internal/config"
)

// newS3ClientPair builds internal and presigning S3 clients supporting AWS IAM roles (EC2 IMDSv2)
// as well as static credentials + custom endpoints (MinIO, Cloudflare R2, Oracle Cloud S3-compat).
func newS3ClientPair(cfg *config.Config) (*s3.Client, *s3.Client) {
	region := strings.TrimSpace(cfg.S3Region)
	if region == "" {
		region = "us-east-1"
	}

	var creds aws.CredentialsProvider
	useStatic := !cfg.S3UseIAM && strings.TrimSpace(cfg.S3AccessKey) != "" && strings.TrimSpace(cfg.S3SecretKey) != ""
	if useStatic {
		creds = credentials.NewStaticCredentialsProvider(cfg.S3AccessKey, cfg.S3SecretKey, "")
	} else {
		awsCfg, err := awsconfig.LoadDefaultConfig(context.Background(), awsconfig.WithRegion(region))
		if err != nil {
			log.Printf("warning: failed loading default AWS config for S3 IAM credentials: %v", err)
		} else {
			creds = awsCfg.Credentials
		}
	}

	usePathStyle := cfg.S3PathStyle || strings.TrimSpace(cfg.S3Endpoint) != ""
	newClient := func(endpoint string) *s3.Client {
		opts := s3.Options{
			Region:       region,
			Credentials:  creds,
			UsePathStyle: usePathStyle,
		}
		if trimmed := strings.TrimSpace(endpoint); trimmed != "" {
			opts.BaseEndpoint = aws.String(trimmed)
		}
		return s3.New(opts)
	}

	internalClient := newClient(cfg.S3Endpoint)
	publicEndpoint := strings.TrimSpace(cfg.S3PublicEndpoint)
	if publicEndpoint == "" && strings.TrimSpace(cfg.S3Endpoint) != "" {
		publicEndpoint = strings.TrimSpace(cfg.S3Endpoint)
	}
	publicClient := newClient(publicEndpoint)

	return internalClient, publicClient
}
