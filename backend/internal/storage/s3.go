package storage

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/md5"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/google/uuid"
	"github.com/nexus-collab/backend/internal/config"
)

const (
	MaxZipFiles             = 1000
	MaxZipUncompressedBytes = int64(2) << 30 // 2 GiB bomb protection cap
	SinglePutThreshold      = 10 * 1024 * 1024
	MultipartChunkSize      = 8 * 1024 * 1024
	MaxUploadSizeBytes      = int64(5) << 30 // 5 GiB
)

// ZipEntry describes a single file or directory inside a .zip archive.
type ZipEntry struct {
	Path             string `json:"path"`
	Size             int64  `json:"size"`
	CompressedSize   int64  `json:"compressed_size"`
	IsDir            bool   `json:"is_dir"`
}

// CompletedPart represents an uploaded multipart chunk ETag.
type CompletedPart struct {
	PartNumber int32  `json:"part_number"`
	ETag       string `json:"etag"`
}

// Store provides S3/R2/MinIO operations with optional local-disk fallback for dev when MinIO/R2 is offline.
type Store struct {
	client         *s3.Client
	presigner      *s3.PresignClient
	bucket         string
	localRoot      string
	localPublicURL string
	localSecret    [32]byte
}

// NewStore builds an S3-compatible client usable with both Cloudflare R2 and MinIO.
func NewStore(cfg *config.Config) *Store {
	creds := credentials.NewStaticCredentialsProvider(cfg.S3AccessKey, cfg.S3SecretKey, "")

	newClient := func(endpoint string) *s3.Client {
		return s3.New(s3.Options{
			Region:       cfg.S3Region,
			Credentials:  creds,
			BaseEndpoint: aws.String(endpoint),
			UsePathStyle: true,
		})
	}

	internalClient := newClient(cfg.S3Endpoint)
	publicClient := newClient(cfg.S3PublicEndpoint)

	return &Store{
		client:    internalClient,
		presigner: s3.NewPresignClient(publicClient),
		bucket:    cfg.S3Bucket,
	}
}

// EnableLocalFallback activates HMAC-signed local disk storage when S3/MinIO is unreachable in development.
func (s *Store) EnableLocalFallback(rootDir, publicObjectEndpoint string, signingSecret []byte) error {
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Join(absRoot, "_multipart"), 0o755); err != nil {
		return err
	}
	s.localRoot = absRoot
	s.localPublicURL = strings.TrimRight(publicObjectEndpoint, "/")
	s.localSecret = sha256.Sum256(signingSecret)
	return nil
}

// IsLocalFallback reports whether Store is serving objects from local disk instead of S3/R2.
func (s *Store) IsLocalFallback() bool {
	return s.localRoot != ""
}

func (s *Store) localObjectPath(key string) (string, error) {
	if s.localRoot == "" {
		return "", errors.New("local storage not enabled")
	}
	trimmed := strings.TrimSpace(strings.ReplaceAll(key, "\\", "/"))
	if trimmed == "" || strings.HasPrefix(trimmed, "/") || strings.Contains(trimmed, "..") {
		return "", errors.New("invalid object key")
	}
	cleaned := strings.TrimPrefix(path.Clean("/"+trimmed), "/")
	if cleaned == "" || cleaned == "." || strings.HasPrefix(cleaned, "_multipart") {
		return "", errors.New("invalid object key")
	}
	full := filepath.Join(s.localRoot, filepath.FromSlash(cleaned))
	rel, err := filepath.Rel(s.localRoot, full)
	if err != nil || rel == "." || strings.HasPrefix(rel, "..") {
		return "", errors.New("invalid storage path")
	}
	return full, nil
}

func (s *Store) localMultipartDir(uploadID string) (string, error) {
	cleanID := filepath.Base(strings.TrimSpace(uploadID))
	if cleanID == "" || cleanID == "." || cleanID == ".." || strings.ContainsAny(uploadID, `/\`) {
		return "", errors.New("invalid upload_id")
	}
	return filepath.Join(s.localRoot, "_multipart", cleanID), nil
}

func (s *Store) computeLocalSig(op, key, uploadID, partNum, fileName, mimeType, dl, exp string) string {
	mac := hmac.New(sha256.New, s.localSecret[:])
	mac.Write([]byte(strings.Join([]string{op, key, uploadID, partNum, fileName, mimeType, dl, exp}, "\n")))
	return hex.EncodeToString(mac.Sum(nil))
}

func (s *Store) buildLocalSignedURL(op, key, uploadID, partNum, fileName, mimeType, dl string, ttl time.Duration) string {
	exp := strconv.FormatInt(time.Now().UTC().Add(ttl).Unix(), 10)
	sig := s.computeLocalSig(op, key, uploadID, partNum, fileName, mimeType, dl, exp)
	q := url.Values{}
	q.Set("op", op)
	q.Set("key", key)
	q.Set("exp", exp)
	q.Set("sig", sig)
	if uploadID != "" {
		q.Set("uploadId", uploadID)
	}
	if partNum != "" {
		q.Set("partNumber", partNum)
	}
	if fileName != "" {
		q.Set("name", fileName)
	}
	if mimeType != "" {
		q.Set("mime", mimeType)
	}
	if dl != "" {
		q.Set("dl", dl)
	}
	return s.localPublicURL + "?" + q.Encode()
}

// VerifyLocalRequest validates expiry and HMAC signature on local-storage signed HTTP requests.
func (s *Store) VerifyLocalRequest(expectedOp, key, uploadID, partNum, fileName, mimeType, dl, expStr, sigHex string) error {
	if s.localRoot == "" {
		return errors.New("local storage is disabled")
	}
	expUnix, err := strconv.ParseInt(expStr, 10, 64)
	if err != nil || time.Now().UTC().Unix() > expUnix {
		return errors.New("signed storage URL expired")
	}
	gotSig, err := hex.DecodeString(sigHex)
	if err != nil {
		return errors.New("invalid signature encoding")
	}
	wantHex := s.computeLocalSig(expectedOp, key, uploadID, partNum, fileName, mimeType, dl, expStr)
	wantSig, _ := hex.DecodeString(wantHex)
	if !hmac.Equal(gotSig, wantSig) {
		return errors.New("invalid storage signature")
	}
	return nil
}

// SaveLocalUpload writes either a full single object or a multipart chunk cleanly on local disk.
func (s *Store) SaveLocalUpload(key, uploadID string, partNumber int32, data []byte) (string, error) {
	if int64(len(data)) > MaxUploadSizeBytes {
		return "", errors.New("upload exceeds maximum size")
	}
	sum := md5.Sum(data)
	etag := `"` + hex.EncodeToString(sum[:]) + `"`

	if uploadID != "" && partNumber > 0 {
		dir, err := s.localMultipartDir(uploadID)
		if err != nil {
			return "", err
		}
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return "", err
		}
		partFile := filepath.Join(dir, fmt.Sprintf("part-%06d", partNumber))
		if err := os.WriteFile(partFile, data, 0o644); err != nil {
			return "", err
		}
		return etag, nil
	}

	dest, err := s.localObjectPath(key)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return "", err
	}
	tmp := dest + ".uploading-" + uuid.NewString()
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		return "", err
	}
	return etag, nil
}

// OpenLocalObject verifies the local path and returns the safe absolute path plus inline/attachment disposition.
func (s *Store) OpenLocalObject(key, fileName, mimeType string, download bool) (absPath string, disposition string, safeMime string, err error) {
	absPath, err = s.localObjectPath(key)
	if err != nil {
		return "", "", "", err
	}
	info, statErr := os.Stat(absPath)
	if statErr != nil || info.IsDir() {
		return "", "", "", errors.New("object not found")
	}
	safeMime = strings.TrimSpace(mimeType)
	if safeMime == "" {
		safeMime = "application/octet-stream"
	}
	disposition = "inline"
	if download || !IsSafeInlineMime(safeMime) {
		disposition = fmt.Sprintf(`attachment; filename="%s"`, sanitizeFilename(fileName))
		if !IsSafeInlineMime(safeMime) {
			safeMime = "application/octet-stream"
		}
	}
	return absPath, disposition, safeMime, nil
}

// EnsureBucket verifies or creates the target S3/R2 bucket cleanly.
func (s *Store) EnsureBucket(ctx context.Context) error {
	if s.localRoot != "" {
		return nil
	}
	_, err := s.client.HeadBucket(ctx, &s3.HeadBucketInput{Bucket: aws.String(s.bucket)})
	if err == nil {
		return nil
	}
	_, err = s.client.CreateBucket(ctx, &s3.CreateBucketInput{Bucket: aws.String(s.bucket)})
	return err
}

// PresignPut creates a short-lived direct PUT URL for single-part uploads.
func (s *Store) PresignPut(ctx context.Context, key, contentType string, ttl time.Duration) (string, error) {
	if s.localRoot != "" {
		if _, err := s.localObjectPath(key); err != nil {
			return "", err
		}
		return s.buildLocalSignedURL("put", key, "", "", "", "", "", ttl), nil
	}
	out, err := s.presigner.PresignPutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(s.bucket),
		Key:         aws.String(key),
		ContentType: aws.String(contentType),
	}, s3.WithPresignExpires(ttl))
	if err != nil {
		return "", err
	}
	return out.URL, nil
}

// PresignGet issues a private presigned GET URL with safe Content-Disposition headers.
func (s *Store) PresignGet(ctx context.Context, key, fileName, mimeType string, download bool, ttl time.Duration) (string, error) {
	if s.localRoot != "" {
		dl := "0"
		if download {
			dl = "1"
		}
		return s.buildLocalSignedURL("get", key, "", "", sanitizeFilename(fileName), mimeType, dl, ttl), nil
	}
	disp := "inline"
	// Force attachment for SVG, HTML, or archives to eliminate inline XSS risks.
	if download || !IsSafeInlineMime(mimeType) {
		disp = fmt.Sprintf(`attachment; filename="%s"`, sanitizeFilename(fileName))
	}

	out, err := s.presigner.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket:                     aws.String(s.bucket),
		Key:                        aws.String(key),
		ResponseContentDisposition: aws.String(disp),
	}, s3.WithPresignExpires(ttl))
	if err != nil {
		return "", err
	}
	return out.URL, nil
}

// CreateMultipart starts an S3 multipart upload and returns its UploadId.
func (s *Store) CreateMultipart(ctx context.Context, key, contentType string) (string, error) {
	if s.localRoot != "" {
		if _, err := s.localObjectPath(key); err != nil {
			return "", err
		}
		id := uuid.NewString()
		dir, _ := s.localMultipartDir(id)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return "", err
		}
		return id, nil
	}
	out, err := s.client.CreateMultipartUpload(ctx, &s3.CreateMultipartUploadInput{
		Bucket:      aws.String(s.bucket),
		Key:         aws.String(key),
		ContentType: aws.String(contentType),
	})
	if err != nil {
		return "", err
	}
	return aws.ToString(out.UploadId), nil
}

// PresignUploadPart signs an individual chunk upload URL for multi-GB creative files.
func (s *Store) PresignUploadPart(ctx context.Context, key, uploadID string, partNumber int32, ttl time.Duration) (string, error) {
	if s.localRoot != "" {
		if _, err := s.localObjectPath(key); err != nil {
			return "", err
		}
		return s.buildLocalSignedURL("put", key, uploadID, strconv.FormatInt(int64(partNumber), 10), "", "", "", ttl), nil
	}
	out, err := s.presigner.PresignUploadPart(ctx, &s3.UploadPartInput{
		Bucket:     aws.String(s.bucket),
		Key:        aws.String(key),
		UploadId:   aws.String(uploadID),
		PartNumber: aws.Int32(partNumber),
	}, s3.WithPresignExpires(ttl))
	if err != nil {
		return "", err
	}
	return out.URL, nil
}

// CompleteMultipart finalizes an S3 multipart upload.
func (s *Store) CompleteMultipart(ctx context.Context, key, uploadID string, parts []CompletedPart) error {
	if s.localRoot != "" {
		dest, err := s.localObjectPath(key)
		if err != nil {
			return err
		}
		dir, err := s.localMultipartDir(uploadID)
		if err != nil {
			return err
		}
		sorted := append([]CompletedPart(nil), parts...)
		sort.Slice(sorted, func(i, j int) bool { return sorted[i].PartNumber < sorted[j].PartNumber })
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return err
		}
		tmp := dest + ".assembling-" + uuid.NewString()
		outF, err := os.Create(tmp)
		if err != nil {
			return err
		}
		for _, p := range sorted {
			partFile := filepath.Join(dir, fmt.Sprintf("part-%06d", p.PartNumber))
			inF, err := os.Open(partFile)
			if err != nil {
				outF.Close()
				_ = os.Remove(tmp)
				return err
			}
			_, copyErr := io.Copy(outF, inF)
			inF.Close()
			if copyErr != nil {
				outF.Close()
				_ = os.Remove(tmp)
				return copyErr
			}
		}
		if err := outF.Close(); err != nil {
			_ = os.Remove(tmp)
			return err
		}
		if err := os.Rename(tmp, dest); err != nil {
			_ = os.Remove(tmp)
			return err
		}
		_ = os.RemoveAll(dir)
		return nil
	}
	s3Parts := make([]types.CompletedPart, 0, len(parts))
	for _, p := range parts {
		etag := p.ETag
		if !strings.HasPrefix(etag, `"`) {
			etag = `"` + etag + `"`
		}
		s3Parts = append(s3Parts, types.CompletedPart{
			PartNumber: aws.Int32(p.PartNumber),
			ETag:       aws.String(etag),
		})
	}
	_, err := s.client.CompleteMultipartUpload(ctx, &s3.CompleteMultipartUploadInput{
		Bucket:          aws.String(s.bucket),
		Key:             aws.String(key),
		UploadId:        aws.String(uploadID),
		MultipartUpload: &types.CompletedMultipartUpload{Parts: s3Parts},
	})
	return err
}

// AbortMultipart cancels an in-progress S3 multipart upload to reclaim storage.
func (s *Store) AbortMultipart(ctx context.Context, key, uploadID string) error {
	if s.localRoot != "" {
		if dir, err := s.localMultipartDir(uploadID); err == nil {
			_ = os.RemoveAll(dir)
		}
		return nil
	}
	_, err := s.client.AbortMultipartUpload(ctx, &s3.AbortMultipartUploadInput{
		Bucket:   aws.String(s.bucket),
		Key:      aws.String(key),
		UploadId: aws.String(uploadID),
	})
	return err
}

// DeleteObject deletes an object from S3/R2 or local fallback storage.
func (s *Store) DeleteObject(ctx context.Context, key string) error {
	if s.localRoot != "" {
		p, err := s.localObjectPath(key)
		if err != nil {
			return err
		}
		if err := os.Remove(p); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	_, err := s.client.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(key),
	})
	return err
}

// HeadAndSniff inspects object metadata and first 512 bytes to reject disguised executables.
func (s *Store) HeadAndSniff(ctx context.Context, key, fileName string) (sizeBytes int64, detectedMime string, err error) {
	if s.localRoot != "" {
		p, err := s.localObjectPath(key)
		if err != nil {
			return 0, "", err
		}
		f, err := os.Open(p)
		if err != nil {
			return 0, "", fmt.Errorf("object not found in storage: %w", err)
		}
		info, statErr := f.Stat()
		if statErr != nil {
			f.Close()
			return 0, "", statErr
		}
		buf := make([]byte, 512)
		n, _ := io.ReadFull(f, buf)
		f.Close()
		headerBytes := buf[:n]
		if IsExecutableMagic(headerBytes) {
			_ = s.DeleteObject(ctx, key)
			return 0, "", errors.New("executable binaries are blocked for workspace security")
		}
		return info.Size(), DetectSafeMime(headerBytes, fileName, ""), nil
	}

	head, err := s.client.HeadObject(ctx, &s3.HeadObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return 0, "", fmt.Errorf("object not found in storage: %w", err)
	}
	sizeBytes = aws.ToInt64(head.ContentLength)

	rangeRes, err := s.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(key),
		Range:  aws.String("bytes=0-511"),
	})
	if err != nil {
		return 0, "", fmt.Errorf("failed to inspect file header: %w", err)
	}
	defer rangeRes.Body.Close()

	headerBytes, err := io.ReadAll(io.LimitReader(rangeRes.Body, 512))
	if err != nil {
		return 0, "", err
	}

	if IsExecutableMagic(headerBytes) {
		_ = s.DeleteObject(ctx, key)
		return 0, "", errors.New("executable binaries are blocked for workspace security")
	}

	detectedMime = DetectSafeMime(headerBytes, fileName, aws.ToString(head.ContentType))
	return sizeBytes, detectedMime, nil
}

// InspectZipObject reads a .zip central directory using HTTP Range requests or local file reads (zero full-file buffering).
func (s *Store) InspectZipObject(ctx context.Context, key string, sizeBytes int64) ([]ZipEntry, error) {
	if sizeBytes <= 0 {
		return nil, errors.New("empty zip archive")
	}
	if s.localRoot != "" {
		p, err := s.localObjectPath(key)
		if err != nil {
			return nil, err
		}
		f, err := os.Open(p)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		return InspectZipReaderAt(f, sizeBytes)
	}
	ra := &s3ReaderAt{ctx: ctx, client: s.client, bucket: s.bucket, key: key, size: sizeBytes}
	return InspectZipReaderAt(ra, sizeBytes)
}

// InspectZipReaderAt parses a zip directory while enforcing file-count and uncompressed-size bomb caps.
func InspectZipReaderAt(ra io.ReaderAt, sizeBytes int64) ([]ZipEntry, error) {
	zr, err := zip.NewReader(ra, sizeBytes)
	if err != nil {
		return nil, fmt.Errorf("invalid zip archive: %w", err)
	}
	if len(zr.File) > MaxZipFiles {
		return nil, fmt.Errorf("zip exceeds max allowed file count (%d)", MaxZipFiles)
	}

	var totalUncompressed int64
	entries := make([]ZipEntry, 0, len(zr.File))
	for _, f := range zr.File {
		if f.UncompressedSize64 > uint64(MaxZipUncompressedBytes) {
			return nil, errors.New("zip rejected: file entry exceeds 2 GiB safety limit")
		}
		totalUncompressed += int64(f.UncompressedSize64)
		if totalUncompressed > MaxZipUncompressedBytes {
			return nil, errors.New("zip rejected: uncompressed size exceeds 2 GiB safety limit")
		}
		entries = append(entries, ZipEntry{
			Path:           filepath.ToSlash(f.Name),
			Size:           int64(f.UncompressedSize64),
			CompressedSize: int64(f.CompressedSize64),
			IsDir:          f.FileInfo().IsDir(),
		})
	}
	return entries, nil
}

type s3ReaderAt struct {
	ctx       context.Context
	client    *s3.Client
	bucket    string
	key       string
	size      int64
	tailStart int64
	tailBuf   []byte
}

func (r *s3ReaderAt) ReadAt(p []byte, off int64) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if off >= r.size {
		return 0, io.EOF
	}
	end := off + int64(len(p)) - 1
	if end >= r.size {
		end = r.size - 1
	}

	// Read-ahead cache for the tail 128 KiB where zip central directory lives (cuts S3 round-trips ~20x).
	const tailWindow int64 = 128 * 1024
	if r.tailBuf == nil && r.size > 0 {
		tStart := r.size - tailWindow
		if tStart < 0 {
			tStart = 0
		}
		if out, err := r.client.GetObject(r.ctx, &s3.GetObjectInput{
			Bucket: aws.String(r.bucket),
			Key:    aws.String(r.key),
			Range:  aws.String(fmt.Sprintf("bytes=%d-%d", tStart, r.size-1)),
		}); err == nil {
			buf, readErr := io.ReadAll(out.Body)
			out.Body.Close()
			if readErr == nil && len(buf) > 0 {
				r.tailStart = tStart
				r.tailBuf = buf
			}
		}
	}

	if r.tailBuf != nil && off >= r.tailStart && end < r.tailStart+int64(len(r.tailBuf)) {
		n := copy(p, r.tailBuf[off-r.tailStart:end-r.tailStart+1])
		if n < len(p) {
			return n, io.EOF
		}
		return n, nil
	}

	rangeHeader := fmt.Sprintf("bytes=%d-%d", off, end)
	out, err := r.client.GetObject(r.ctx, &s3.GetObjectInput{
		Bucket: aws.String(r.bucket),
		Key:    aws.String(r.key),
		Range:  aws.String(rangeHeader),
	})
	if err != nil {
		return 0, err
	}
	defer out.Body.Close()

	n, err := io.ReadFull(out.Body, p[:end-off+1])
	if errors.Is(err, io.ErrUnexpectedEOF) {
		return n, io.EOF
	}
	return n, err
}

// IsExecutableMagic checks PE/MZ, ELF, and Mach-O headers to block spoofed binaries.
func IsExecutableMagic(b []byte) bool {
	if len(b) >= 2 && b[0] == 'M' && b[1] == 'Z' {
		return true // Windows PE / EXE / DLL
	}
	if len(b) >= 4 && bytes.Equal(b[:4], []byte{0x7f, 'E', 'L', 'F'}) {
		return true // Linux ELF
	}
	if len(b) >= 4 {
		// Mach-O 32/64/universal magic bytes
		m := b[:4]
		if bytes.Equal(m, []byte{0xFE, 0xED, 0xFA, 0xCE}) ||
			bytes.Equal(m, []byte{0xCE, 0xFA, 0xED, 0xFE}) ||
			bytes.Equal(m, []byte{0xFE, 0xED, 0xFA, 0xCF}) ||
			bytes.Equal(m, []byte{0xCF, 0xFA, 0xED, 0xFE}) ||
			bytes.Equal(m, []byte{0xCA, 0xFE, 0xBA, 0xBE}) {
			return true
		}
	}
	return false
}

// DetectSafeMime inspects magic bytes first and falls back cleanly for container/office extensions.
func DetectSafeMime(header []byte, fileName, declaredMime string) string {
	sniffed := http.DetectContentType(header)
	ext := strings.ToLower(filepath.Ext(fileName))

	if sniffed == "video/webm" {
		if ext == ".mkv" || ext == ".mk3d" {
			return "video/x-matroska"
		}
		if ext == ".mka" {
			return "audio/x-matroska"
		}
	}
	if strings.HasPrefix(sniffed, "image/") || strings.HasPrefix(sniffed, "video/") || strings.HasPrefix(sniffed, "audio/") || sniffed == "application/pdf" {
		return sniffed
	}
	if ext == ".pdf" && (bytes.Contains(header, []byte("%PDF-")) || strings.EqualFold(strings.TrimSpace(declaredMime), "application/pdf")) {
		return "application/pdf"
	}
	if sniffed == "application/zip" {
		switch ext {
		case ".xlsx":
			return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
		case ".docx":
			return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
		case ".pptx":
			return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
		default:
			return "application/zip"
		}
	}
	// ISO Base Media (MP4 / M4V / QuickTime MOV / 3GP / M4A / AVIF / HEIC) ftyp box
	if len(header) >= 12 && string(header[4:8]) == "ftyp" {
		brand := string(header[8:12])
		switch {
		case brand == "avif" || brand == "avis" || ext == ".avif":
			return "image/avif"
		case brand == "heic" || brand == "heix" || brand == "mif1" || ext == ".heic":
			return "image/heic"
		case brand == "M4A " || ext == ".m4a":
			return "audio/mp4"
		case brand == "qt  " || ext == ".mov":
			return "video/quicktime"
		case strings.HasPrefix(brand, "3gp") || ext == ".3gp":
			return "video/3gpp"
		case strings.HasPrefix(brand, "3g2") || ext == ".3g2":
			return "video/3gpp2"
		default:
			return "video/mp4"
		}
	}
	// EBML container (Matroska .mkv / WebM .webm / .mka)
	if len(header) >= 4 && header[0] == 0x1A && header[1] == 0x45 && header[2] == 0xDF && header[3] == 0xA3 {
		if ext == ".webm" || bytes.Contains(header, []byte("webm")) {
			return "video/webm"
		}
		if ext == ".mka" {
			return "audio/x-matroska"
		}
		return "video/x-matroska"
	}
	// RIFF AVI video
	if len(header) >= 12 && string(header[0:4]) == "RIFF" && string(header[8:12]) == "AVI " {
		return "video/x-msvideo"
	}
	// Flash Video (.flv)
	if len(header) >= 4 && string(header[0:4]) == "FLV\x01" {
		return "video/x-flv"
	}
	// Windows Media ASF (.wmv / .wma)
	if len(header) >= 8 && bytes.Equal(header[0:8], []byte{0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11}) {
		if ext == ".wma" {
			return "audio/x-ms-wma"
		}
		return "video/x-ms-wmv"
	}
	// Ogg container (.ogv / .ogg / .oga)
	if len(header) >= 4 && string(header[0:4]) == "OggS" {
		if ext == ".ogv" {
			return "video/ogg"
		}
		return "audio/ogg"
	}
	// FLAC lossless audio
	if len(header) >= 4 && string(header[0:4]) == "fLaC" {
		return "audio/flac"
	}
	// MPEG Program Stream (.mpg / .mpeg / .vob) & Binary MPEG Transport Stream (.m2ts / .mts)
	if len(header) >= 4 && bytes.Equal(header[0:4], []byte{0x00, 0x00, 0x01, 0xBA}) {
		return "video/mpeg"
	}
	if len(header) >= 189 && header[0] == 0x47 && header[188] == 0x47 &&
		(ext == ".m2ts" || ext == ".mts" || (ext == ".ts" && !strings.HasPrefix(sniffed, "text/"))) {
		return "video/mp2t"
	}
	if (strings.HasPrefix(declaredMime, "video/") || strings.HasPrefix(declaredMime, "image/") || strings.HasPrefix(declaredMime, "audio/")) &&
		!strings.Contains(strings.ToLower(declaredMime), "svg") {
		return strings.Split(strings.TrimSpace(declaredMime), ";")[0]
	}
	return sniffed
}

// IsSafeInlineMime determines whether an asset can be rendered inline vs forced download.
func IsSafeInlineMime(mime string) bool {
	base := strings.TrimSpace(strings.ToLower(strings.Split(mime, ";")[0]))
	if strings.HasPrefix(base, "image/svg") || strings.Contains(base, "html") || strings.Contains(base, "javascript") || strings.Contains(base, "xml") {
		return false
	}
	return strings.HasPrefix(base, "image/") ||
		strings.HasPrefix(base, "video/") ||
		strings.HasPrefix(base, "audio/") ||
		base == "application/pdf"
}

func sanitizeFilename(name string) string {
	clean := strings.NewReplacer(`"`, "", "\r", "", "\n", "", ";", "_").Replace(name)
	clean = filepath.Base(clean)
	if clean == "" || clean == "." || clean == ".." {
		return "download"
	}
	return clean
}
