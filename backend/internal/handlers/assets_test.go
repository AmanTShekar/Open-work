package handlers

import (
	"testing"

	"github.com/nexus-collab/backend/internal/rbac"
)

func TestExtractDriveFileID(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing", "1AbCdEfGhIjKlMnOpQrStUvWxYz123456"},
		{"https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456", "1AbCdEfGhIjKlMnOpQrStUvWxYz123456"},
		{"https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456", "1AbCdEfGhIjKlMnOpQrStUvWxYz123456"},
		{"https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/edit", "1AbCdEfGhIjKlMnOpQrStUvWxYz123456"},
		{"1AbCdEfGhIjKlMnOpQrStUvWxYz123456", "1AbCdEfGhIjKlMnOpQrStUvWxYz123456"},
		{"https://example.com/not-drive", ""},
	}
	for _, tc := range cases {
		if got := ExtractDriveFileID(tc.in); got != tc.want {
			t.Fatalf("ExtractDriveFileID(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestAssetRoleThresholdAndEditMatrix(t *testing.T) {
	creator := "user-creator"
	devRole := "role-dev"
	memberRole := "role-member"

	metaRoleRestricted := assetAuthMeta{
		AccessScope:         "role_level",
		MinRolePosition:     60,
		AllowedRoleIDs:      []string{devRole},
		EditMinRolePosition: 70,
		CreatedBy:           &creator,
	}

	devAccess := &rbac.GroupAccess{
		Permissions:  rbac.OpenGroupBaseline | rbac.PermAttachFiles | rbac.PermEditAssets,
		RoleID:       devRole,
		RolePosition: 70,
	}
	memberAccess := &rbac.GroupAccess{
		Permissions:  rbac.OpenGroupBaseline | rbac.PermAttachFiles,
		RoleID:       memberRole,
		RolePosition: 40,
	}
	creativeAccessNoEdit := &rbac.GroupAccess{
		Permissions:  rbac.OpenGroupBaseline | rbac.PermAttachFiles,
		RoleID:       "role-creative",
		RolePosition: 60,
	}

	if !checkAssetRoleThreshold(devAccess, false, false, metaRoleRestricted) {
		t.Fatal("expected Developer (pos 70, allowed role) to pass role threshold")
	}
	if checkAssetRoleThreshold(memberAccess, false, false, metaRoleRestricted) {
		t.Fatal("expected Member (pos 40) to be denied access to level-60 restricted upload")
	}
	if checkAssetRoleThreshold(creativeAccessNoEdit, false, false, metaRoleRestricted) {
		t.Fatal("expected role not in allowed_role_ids to be denied even if position >= 60")
	}
	if !checkAssetRoleThreshold(memberAccess, false, true, metaRoleRestricted) {
		t.Fatal("expected creator to access their own upload")
	}
	if !canEditAsset(devAccess, "user-dev", false, metaRoleRestricted) {
		t.Fatal("expected Developer with PermEditAssets and pos 70 to edit upload")
	}
	if canEditAsset(memberAccess, "other-member", false, metaRoleRestricted) {
		t.Fatal("expected Member without PermEditAssets not to edit others' upload")
	}
	if !canEditAsset(memberAccess, creator, false, metaRoleRestricted) {
		t.Fatal("expected Creator with PermAttachFiles to edit own upload")
	}
}

func TestInlineFrameCSP(t *testing.T) {
	if got := inlineFrameCSP("http://localhost:3000"); got != "frame-ancestors 'self' http://localhost:3000" {
		t.Fatalf("unexpected inlineFrameCSP: %q", got)
	}
	if got := inlineFrameCSP("http://localhost:3000, https://app.example.com"); got != "frame-ancestors 'self' http://localhost:3000 https://app.example.com" {
		t.Fatalf("unexpected multi-origin inlineFrameCSP: %q", got)
	}
	if got := inlineFrameCSP(""); got != "frame-ancestors 'self'" {
		t.Fatalf("unexpected empty inlineFrameCSP: %q", got)
	}
}
