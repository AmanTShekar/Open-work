package handlers

import (
	"testing"

	"github.com/nexus-collab/backend/internal/rbac"
)

func TestPageViewAndEditPermissions(t *testing.T) {
	authorID := "11111111-1111-1111-1111-111111111111"
	otherID := "22222222-2222-2222-2222-222222222222"
	editorRoleID := "33333333-3333-3333-3333-333333333333"
	viewerRoleID := "44444444-4444-4444-4444-444444444444"

	authorAccess := &rbac.GroupAccess{
		RoleID:       editorRoleID,
		RolePosition: 60,
		Permissions:  rbac.OpenGroupBaseline | rbac.PermEditDocs,
	}
	peerEditorAccess := &rbac.GroupAccess{
		RoleID:       editorRoleID,
		RolePosition: 60,
		Permissions:  rbac.OpenGroupBaseline | rbac.PermEditDocs,
	}
	otherRoleEditorAccess := &rbac.GroupAccess{
		RoleID:       viewerRoleID,
		RolePosition: 40,
		Permissions:  rbac.OpenGroupBaseline | rbac.PermEditDocs,
	}
	viewerOnlyAccess := &rbac.GroupAccess{
		RoleID:       viewerRoleID,
		RolePosition: 40,
		Permissions:  rbac.OpenGroupBaseline,
	}

	authorOnlyDoc := pageAuthMeta{
		CreatedBy:   &authorID,
		AccessScope: "group",
		EditScope:   "author_only",
	}
	if !canViewPage(peerEditorAccess, otherID, false, authorOnlyDoc) {
		t.Fatal("expected group visibility page to be viewable by peer member")
	}
	if !canEditPage(authorAccess, authorID, false, authorOnlyDoc) {
		t.Fatal("expected author to edit their author_only page")
	}
	if canEditPage(peerEditorAccess, otherID, false, authorOnlyDoc) {
		t.Fatal("expected peer editor NOT to edit author_only page")
	}
	if canConfigurePageAccess(peerEditorAccess, otherID, false, authorOnlyDoc) {
		t.Fatal("expected non-author non-admin NOT to change access settings")
	}
	if !canEditPage(viewerOnlyAccess, otherID, true, authorOnlyDoc) {
		t.Fatal("expected org owner to retain governance edit capability")
	}

	privateDraft := pageAuthMeta{
		CreatedBy:   &authorID,
		AccessScope: "author_only",
		EditScope:   "author_only",
	}
	if canViewPage(peerEditorAccess, otherID, false, privateDraft) {
		t.Fatal("expected author_only visibility page to be hidden from non-authors")
	}
	if !canViewPage(authorAccess, authorID, false, privateDraft) {
		t.Fatal("expected author to view their private draft")
	}

	roleScopedDoc := pageAuthMeta{
		CreatedBy:      &authorID,
		AccessScope:    "role_level",
		AllowedRoleIDs: []string{editorRoleID},
		EditScope:      "roles",
		EditRoleIDs:    []string{editorRoleID},
	}
	if canViewPage(viewerOnlyAccess, otherID, false, roleScopedDoc) {
		t.Fatal("expected disallowed role NOT to view role_level restricted page")
	}
	if !canEditPage(peerEditorAccess, otherID, false, roleScopedDoc) {
		t.Fatal("expected matching editor role to edit roles-scoped page")
	}
	if canEditPage(otherRoleEditorAccess, otherID, false, roleScopedDoc) {
		t.Fatal("expected non-matching role NOT to edit roles-scoped page")
	}
}

func TestValidatePageAccessInputNormalization(t *testing.T) {
	roleUUID := "33333333-3333-3333-3333-333333333333"
	meta, err := validatePageAccessInput("group", 50, []string{roleUUID}, "roles", 40, []string{roleUUID})
	if err != nil {
		t.Fatalf("unexpected validation error: %v", err)
	}
	if meta.MinRolePosition != 0 || len(meta.AllowedRoleIDs) != 0 {
		t.Fatalf("expected group scope to clear role restrictions, got %+v", meta)
	}
	if meta.EditScope != "roles" || meta.EditMinRolePosition != 40 || len(meta.EditRoleIDs) != 1 {
		t.Fatalf("expected roles edit scope to retain edit rules, got %+v", meta)
	}

	if _, err := validatePageAccessInput("bad_scope", 0, nil, "group", 0, nil); err == nil {
		t.Fatal("expected error for invalid access_scope")
	}
	if _, err := validatePageAccessInput("role_level", 0, []string{"not-a-uuid"}, "group", 0, nil); err == nil {
		t.Fatal("expected error for invalid allowed_role_ids UUID")
	}
}
