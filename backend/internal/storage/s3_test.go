package storage

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/nexus-collab/backend/internal/config"
)

func TestExecutableMagicBlocked(t *testing.T) {
	if !IsExecutableMagic([]byte{'M', 'Z', 0x90, 0x00}) {
		t.Fatal("expected Windows PE MZ header to be detected")
	}
	if !IsExecutableMagic([]byte{0x7f, 'E', 'L', 'F', 0x02}) {
		t.Fatal("expected Linux ELF header to be detected")
	}
	if !IsExecutableMagic([]byte{0xCF, 0xFA, 0xED, 0xFE}) {
		t.Fatal("expected Mach-O header to be detected")
	}
	if IsExecutableMagic([]byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}) {
		t.Fatal("did not expect PNG header to trigger executable block")
	}
}

func TestSafeInlineMimeAndFilenameSanitization(t *testing.T) {
	blocked := []string{"image/svg+xml", "IMAGE/SVG+XML; charset=utf-8", "text/html", "application/xhtml+xml", "application/javascript", "application/zip"}
	for _, mime := range blocked {
		if IsSafeInlineMime(mime) {
			t.Fatalf("expected MIME %q to be forced as attachment (not inline)", mime)
		}
	}
	allowed := []string{"image/png", "image/webp", "video/mp4", "audio/mpeg", "application/pdf"}
	for _, mime := range allowed {
		if !IsSafeInlineMime(mime) {
			t.Fatalf("expected MIME %q to be safe for inline preview", mime)
		}
	}

	if got := DetectSafeMime([]byte("\xEF\xBB\xBF%PDF-1.7\n"), "spec.pdf", ""); got != "application/pdf" {
		t.Fatalf("expected BOM-prefixed PDF to resolve as application/pdf, got %q", got)
	}
	mkvHeader := []byte{0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 'm', 'a', 't', 'r', 'o', 's', 'k', 'a'}
	if got := DetectSafeMime(mkvHeader, "clip.mkv", ""); got != "video/x-matroska" {
		t.Fatalf("expected MKV EBML header to resolve as video/x-matroska, got %q", got)
	}
	aviHeader := []byte("RIFF\x24\x00\x00\x00AVI LIST")
	if got := DetectSafeMime(aviHeader, "raw.avi", ""); got != "video/avi" && got != "video/x-msvideo" {
		t.Fatalf("expected AVI header to resolve as video/avi or video/x-msvideo, got %q", got)
	}
	avifHeader := []byte("\x00\x00\x00\x18ftypavif\x00\x00\x00\x00")
	if got := DetectSafeMime(avifHeader, "photo.avif", ""); got != "image/avif" {
		t.Fatalf("expected AVIF header to resolve as image/avif, got %q", got)
	}
	tsCode := []byte("export const count: number = 1;\n")
	if got := DetectSafeMime(tsCode, "app.ts", ""); !strings.HasPrefix(got, "text/plain") {
		t.Fatalf("expected TypeScript .ts file to stay text/plain, got %q", got)
	}

	got := sanitizeFilename("../../evil\"\r\n;file.png")
	if strings.ContainsAny(got, "\"\r\n;/\\") {
		t.Fatalf("unsafe characters survived filename sanitization: %q", got)
	}
}

func TestInspectZipReaderAt(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	f1, err := zw.Create("designs/hero.png")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = f1.Write([]byte("fake-png-bytes"))
	f2, err := zw.Create("README.txt")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = f2.Write([]byte("hello"))
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}

	raw := buf.Bytes()
	entries, err := InspectZipReaderAt(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatalf("InspectZipReaderAt failed: %v", err)
	}
	if len(entries) != 2 || entries[0].Path != "designs/hero.png" || entries[1].Path != "README.txt" {
		t.Fatalf("unexpected zip entries: %+v", entries)
	}
}

func TestInspectZipBombFileCountLimit(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for i := 0; i < MaxZipFiles+1; i++ {
		f, err := zw.Create(fmt.Sprintf("f-%d.txt", i))
		if err != nil {
			t.Fatal(err)
		}
		_, _ = f.Write([]byte("x"))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}

	raw := buf.Bytes()
	if _, err := InspectZipReaderAt(bytes.NewReader(raw), int64(len(raw))); err == nil {
		t.Fatal("expected zip archive exceeding MaxZipFiles to be rejected")
	}
}

func TestLocalFallbackLifecycleAndSecurity(t *testing.T) {
	store := NewStore(&config.Config{
		S3Endpoint:       "http://127.0.0.1:9999",
		S3PublicEndpoint: "http://127.0.0.1:9999",
		S3Region:         "auto",
		S3Bucket:         "test-bucket",
	})
	root := t.TempDir()
	if err := store.EnableLocalFallback(root, "http://localhost:8080/api/v1/local-storage/object", []byte("test-secret-key")); err != nil {
		t.Fatalf("EnableLocalFallback failed: %v", err)
	}

	ctx := context.Background()
	putURL, err := store.PresignPut(ctx, "groups/g1/a1/photo.png", "image/png", 5*time.Minute)
	if err != nil {
		t.Fatalf("PresignPut failed: %v", err)
	}
	u, err := url.Parse(putURL)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if err := store.VerifyLocalRequest("put", q.Get("key"), q.Get("uploadId"), q.Get("partNumber"), "", "", "", q.Get("exp"), q.Get("sig")); err != nil {
		t.Fatalf("VerifyLocalRequest put failed: %v", err)
	}
	if err := store.VerifyLocalRequest("put", "groups/g1/a1/tampered.png", "", "", "", "", "", q.Get("exp"), q.Get("sig")); err == nil {
		t.Fatal("expected tampered object key signature check to fail")
	}

	pngHeader := []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00}
	if _, err := store.SaveLocalUpload(q.Get("key"), "", 0, pngHeader); err != nil {
		t.Fatalf("SaveLocalUpload failed: %v", err)
	}
	size, mime, err := store.HeadAndSniff(ctx, q.Get("key"), "photo.png")
	if err != nil || size != int64(len(pngHeader)) || mime != "image/png" {
		t.Fatalf("HeadAndSniff unexpected result: size=%d mime=%s err=%v", size, mime, err)
	}

	// Traversal must fail cleanly
	if _, err := store.PresignPut(ctx, "../../etc/passwd", "text/plain", time.Minute); err == nil {
		t.Fatal("expected path traversal object key to be rejected")
	}

	// Disguised executable must be blocked & deleted
	exeURL, _ := store.PresignPut(ctx, "groups/g1/a2/fake.png", "image/png", time.Minute)
	eq, _ := url.Parse(exeURL)
	_, _ = store.SaveLocalUpload(eq.Query().Get("key"), "", 0, []byte{'M', 'Z', 0x90, 0x00})
	if _, _, err := store.HeadAndSniff(ctx, eq.Query().Get("key"), "fake.png"); err == nil {
		t.Fatal("expected executable magic bytes in local fallback to be blocked")
	}

	// SVG GET must force attachment disposition + octet-stream
	_, _ = store.SaveLocalUpload("groups/g1/a3/icon.svg", "", 0, []byte("<svg></svg>"))
	_, disp, safeMime, err := store.OpenLocalObject("groups/g1/a3/icon.svg", "icon.svg", "image/svg+xml", false)
	if err != nil || !strings.HasPrefix(disp, "attachment;") || safeMime != "application/octet-stream" {
		t.Fatalf("expected SVG to be forced download/octet-stream, got disp=%q mime=%q err=%v", disp, safeMime, err)
	}
}

func TestS3ClientEndpointsAndVirtualHostedMode(t *testing.T) {
	t.Setenv("AWS_ACCESS_KEY_ID", "AKIATESTSTATIC123")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "test-secret-for-presign-unit-test")

	awsStore := NewStore(&config.Config{
		S3UseIAM:    true,
		S3Region:    "ap-south-1",
		S3Bucket:    "openwork-prod-media",
		S3PathStyle: false,
	})
	putURL, err := awsStore.PresignPut(context.Background(), "groups/g1/demo.png", "image/png", 5*time.Minute)
	if err != nil {
		t.Fatalf("PresignPut AWS S3 mode failed: %v", err)
	}
	if !strings.HasPrefix(putURL, "https://openwork-prod-media.s3.ap-south-1.amazonaws.com/groups/g1/demo.png") {
		t.Fatalf("expected virtual-hosted ap-south-1 AWS S3 URL, got %q", putURL)
	}

	ociStore := NewStore(&config.Config{
		S3Endpoint:       "https://ns.compat.objectstorage.ap-hyderabad-1.oraclecloud.com",
		S3PublicEndpoint: "https://ns.compat.objectstorage.ap-hyderabad-1.oraclecloud.com",
		S3Region:         "ap-hyderabad-1",
		S3Bucket:         "openwork-media",
		S3AccessKey:      "oci-key",
		S3SecretKey:      "oci-secret",
		S3PathStyle:      true,
	})
	ociPutURL, err := ociStore.PresignPut(context.Background(), "groups/g1/demo.png", "image/png", 5*time.Minute)
	if err != nil {
		t.Fatalf("PresignPut OCI compat mode failed: %v", err)
	}
	if !strings.HasPrefix(ociPutURL, "https://ns.compat.objectstorage.ap-hyderabad-1.oraclecloud.com/openwork-media/groups/g1/demo.png") {
		t.Fatalf("expected custom path-style endpoint URL, got %q", ociPutURL)
	}
}
