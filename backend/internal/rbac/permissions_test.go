package rbac

import "testing"

func TestPermissionsBitmaskAndEscalationGuard(t *testing.T) {
	presets := DefaultWorkGroupRoles()
	var devPerms, creativePerms, memberPerms, guestPerms int64
	for _, p := range presets {
		switch p.Name {
		case "Developer":
			devPerms = p.Permissions
		case "Creative":
			creativePerms = p.Permissions
		case "Member":
			memberPerms = p.Permissions
		case "Guest":
			guestPerms = p.Permissions
		}
	}

	if !Has(devPerms, PermGitWrite, false) {
		t.Fatal("expected Developer role to have PermGitWrite")
	}
	if !Has(devPerms, PermViewJira|PermManageJira, false) {
		t.Fatal("expected Developer role to have PermViewJira and PermManageJira")
	}
	if Has(creativePerms, PermViewJira, false) || Has(memberPerms, PermViewJira, false) || Has(guestPerms, PermViewJira, false) {
		t.Fatal("expected Creative, Member, and Guest roles NOT to hold PermViewJira by default")
	}
	if !HasAny(memberPerms, PermViewTasks|PermViewJira, false) {
		t.Fatal("expected Member to satisfy PermViewTasks via HasAny")
	}
	if !Has(devPerms, PermEditAssets, false) {
		t.Fatal("expected Developer role to have PermEditAssets")
	}
	if Has(devPerms, PermGitMaintain, false) {
		t.Fatal("did not expect Developer role to have PermGitMaintain")
	}
	if Has(guestPerms, PermEditDocs, false) || Has(guestPerms, PermAttachFiles, false) || Has(guestPerms, PermEditAssets, false) {
		t.Fatal("did not expect Guest role to have edit or upload permissions")
	}
	if !Has(guestPerms, PermViewAssets, false) {
		t.Fatal("expected Guest role to have PermViewAssets")
	}
	if !Has(guestPerms, PermEditDocs, true) {
		t.Fatal("expected OrgOwner override to satisfy any permission")
	}
	if !Has(PermAdministrator, PermManageRoles|PermViewAuditLog, false) {
		t.Fatal("expected PermAdministrator to satisfy all permissions")
	}

	// Ensure PermAdministrator stays safely within JS 53-bit integer range.
	const jsMaxSafeInt = int64(1<<53 - 1)
	if PermAdministrator > jsMaxSafeInt || (PermAdministrator|PermViewGroup) > jsMaxSafeInt {
		t.Fatal("expected PermAdministrator and combined flags to fit in JS safe 53-bit integers")
	}

	// Non-admin with PermManageRoles cannot grant PermAdministrator or PermGitMaintain they don't hold.
	actorPerms := PermViewGroup | PermManageRoles
	if CanGrantPermissions(actorPerms, PermAdministrator, false) {
		t.Fatal("expected privilege escalation to PermAdministrator to be blocked")
	}
	if CanGrantPermissions(actorPerms, PermViewGroup|PermGitMaintain, false) {
		t.Fatal("expected granting unheld PermGitMaintain to be blocked")
	}
	if !CanGrantPermissions(actorPerms, PermViewGroup, false) {
		t.Fatal("expected granting subset of held permissions to succeed")
	}
	if !CanGrantPermissions(actorPerms, PermAdministrator, true) {
		t.Fatal("expected OrgOwner to be able to grant any permissions")
	}
}
