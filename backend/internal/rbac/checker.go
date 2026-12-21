package rbac

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrGroupNotFound = errors.New("work group not found")
	ErrForbidden     = errors.New("insufficient permissions")
)

// GroupAccess captures a user's resolved visibility, role rank, and permission bitmask inside a Work Group.
type GroupAccess struct {
	Visibility   string
	Permissions  int64
	IsMember     bool
	RoleID       string
	RoleName     string
	RoleColor    string
	RolePosition int
}

// ResolveGroupAccess computes the effective permission bitmask and role hierarchy rank for a user in a Work Group.
// Open groups grant read-level access to non-members unless explicitly assigned a role.
func ResolveGroupAccess(ctx context.Context, pool *pgxpool.Pool, groupID, userID string, isOrgOwner bool) (*GroupAccess, error) {
	var visibility string
	err := pool.QueryRow(ctx, `
		SELECT visibility FROM work_groups WHERE id = $1 AND archived_at IS NULL
	`, groupID).Scan(&visibility)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrGroupNotFound
	}
	if err != nil {
		return nil, err
	}

	var roleID, roleName, roleColor string
	var perms int64
	var rolePos int
	memErr := pool.QueryRow(ctx, `
		SELECT r.id::text, r.name, r.color, r.permissions, r.position
		FROM group_memberships gm
		JOIN roles r ON r.id = gm.role_id
		WHERE gm.work_group_id = $1 AND gm.user_id = $2
	`, groupID, userID).Scan(&roleID, &roleName, &roleColor, &perms, &rolePos)

	if isOrgOwner {
		pos := 100
		if memErr == nil && rolePos > pos {
			pos = rolePos
		}
		return &GroupAccess{
			Visibility:   visibility,
			Permissions:  PermAdministrator,
			IsMember:     true,
			RoleID:       roleID,
			RoleName:     "Org Owner",
			RoleColor:    "#f59e0b",
			RolePosition: pos,
		}, nil
	}

	if memErr == nil {
		return &GroupAccess{
			Visibility:   visibility,
			Permissions:  perms,
			IsMember:     true,
			RoleID:       roleID,
			RoleName:     roleName,
			RoleColor:    roleColor,
			RolePosition: rolePos,
		}, nil
	}
	if !errors.Is(memErr, pgx.ErrNoRows) {
		return nil, memErr
	}

	if visibility == "private" {
		return &GroupAccess{Visibility: visibility, Permissions: 0, IsMember: false}, nil
	}

	// Open work groups allow company members to view overview, docs, tasks, and chat.
	return &GroupAccess{
		Visibility:   visibility,
		Permissions:  OpenGroupBaseline,
		IsMember:     false,
		RoleName:     "Open Access",
		RoleColor:    "#71717a",
		RolePosition: 0,
	}, nil
}

// RequireGroupPerm verifies that the user has the required permission bitmask inside groupID.
func RequireGroupPerm(ctx context.Context, pool *pgxpool.Pool, groupID, userID string, isOrgOwner bool, required int64) error {
	access, err := ResolveGroupAccess(ctx, pool, groupID, userID, isOrgOwner)
	if err != nil {
		return err
	}
	if !Has(access.Permissions, required, isOrgOwner) {
		return ErrForbidden
	}
	return nil
}

// HasAny reports whether bitmask satisfies at least one bit in candidateMask (or Administrator/OrgOwner override).
func HasAny(bitmask int64, candidateMask int64, isOrgOwner bool) bool {
	if isOrgOwner || (bitmask&PermAdministrator) != 0 {
		return true
	}
	return (bitmask & candidateMask) != 0
}
