package handlers

import (
	"encoding/json"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

// ListAuditLogs returns immutable security & activity logs for the Org Owner or Group Audit Viewers.
func (e *Env) ListAuditLogs(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Query("work_group_id")

	if groupID != "" {
		if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermViewAuditLog); err != nil {
			return handleRBACErr(c, err)
		}
	} else if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only organization owner can view global audit logs"})
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT a.id, COALESCE(u.username, 'system'), a.work_group_id, a.action,
		       a.target_type, a.target_id, a.metadata_json, a.ip_address, a.created_at
		FROM audit_logs a
		LEFT JOIN users u ON u.id = a.actor_id
		WHERE ($1 = '' OR a.work_group_id::text = $1)
		ORDER BY a.created_at DESC
		LIMIT 100
	`, groupID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to fetch audit logs"})
	}
	defer rows.Close()

	type auditDTO struct {
		ID          string          `json:"id"`
		Actor       string          `json:"actor"`
		WorkGroupID *string         `json:"work_group_id"`
		Action      string          `json:"action"`
		TargetType  string          `json:"target_type"`
		TargetID    string          `json:"target_id"`
		Metadata    json.RawMessage `json:"metadata"`
		IPAddress   string          `json:"ip_address"`
		CreatedAt   time.Time       `json:"created_at"`
	}
	logs := []auditDTO{}
	for rows.Next() {
		var l auditDTO
		if err := rows.Scan(&l.ID, &l.Actor, &l.WorkGroupID, &l.Action, &l.TargetType, &l.TargetID, &l.Metadata, &l.IPAddress, &l.CreatedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		logs = append(logs, l)
	}
	return c.JSON(fiber.Map{"audit_logs": logs})
}

// GetSystemStatus returns backup readiness and subsystem configuration metrics for the Org Owner.
func (e *Env) GetSystemStatus(c *fiber.Ctx) error {
	_, isOwner := security.CurrentUser(c)
	if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only organization owner can inspect system status"})
	}

	var activeUsers, workGroups, totalAssets, activeShares, automationRules int
	_ = e.Pool.QueryRow(c.Context(), `SELECT COUNT(*) FROM users WHERE is_active = TRUE`).Scan(&activeUsers)
	_ = e.Pool.QueryRow(c.Context(), `SELECT COUNT(*) FROM work_groups WHERE archived_at IS NULL`).Scan(&workGroups)
	_ = e.Pool.QueryRow(c.Context(), `SELECT COUNT(*) FROM assets WHERE deleted_at IS NULL`).Scan(&totalAssets)
	_ = e.Pool.QueryRow(c.Context(), `SELECT COUNT(*) FROM guest_share_links WHERE revoked_at IS NULL AND expires_at > NOW()`).Scan(&activeShares)
	_ = e.Pool.QueryRow(c.Context(), `SELECT COUNT(*) FROM automation_rules WHERE enabled = TRUE`).Scan(&automationRules)

	return c.JSON(fiber.Map{
		"subsystems": fiber.Map{
			"database":           true,
			"object_storage":     e.Store != nil,
			"gitea_git":          e.Git != nil && e.Git.Configured(),
			"livekit_webrtc":     e.Config.LiveKitAPIKey != "" && e.Config.LiveKitAPISecret != "",
			"google_drive_oauth": e.Config.GoogleClientID != "" && e.Config.GoogleClientSecret != "",
			"restic_backups":     e.Config.ResticRepository != "" && e.Config.ResticPassword != "",
		},
		"metrics": fiber.Map{
			"active_users":     activeUsers,
			"work_groups":      workGroups,
			"active_assets":    totalAssets,
			"guest_shares":     activeShares,
			"automation_rules": automationRules,
		},
	})
}
