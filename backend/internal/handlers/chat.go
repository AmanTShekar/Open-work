package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/contrib/websocket"
	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
	"github.com/nexus-collab/backend/internal/ws"
)

var mentionRe = regexp.MustCompile(`@([a-zA-Z0-9_.-]{3,32})`)

// ChannelReadReceiptDTO records when a participant last read messages in a DM channel.
type ChannelReadReceiptDTO struct {
	UserID     string    `json:"user_id"`
	LastReadAt time.Time `json:"last_read_at"`
}

// ChannelDTO describes a text, voice, git_feed, or DM channel.
type ChannelDTO struct {
	ID                  string                  `json:"id"`
	WorkGroupID         *string                 `json:"work_group_id"`
	Kind                string                  `json:"kind"`
	Visibility          string                  `json:"visibility"`
	Name                string                  `json:"name"`
	Topic               string                  `json:"topic"`
	CreatedAt           time.Time               `json:"created_at"`
	AllowedRoleIDs      []string                `json:"allowed_role_ids,omitempty"`
	VoiceParticipants   []ws.VoiceParticipant   `json:"voice_participants,omitempty"`
	DMUserIDs           []string                `json:"dm_user_ids,omitempty"`
	LastMessageBody     string                  `json:"last_message_body,omitempty"`
	LastMessageAuthor   string                  `json:"last_message_author,omitempty"`
	LastMessageAuthorID *string                 `json:"last_message_author_id,omitempty"`
	LastMessageAt       *time.Time              `json:"last_message_at,omitempty"`
	UnreadCount         int                     `json:"unread_count"`
	ReadReceipts        []ChannelReadReceiptDTO `json:"read_receipts,omitempty"`
}

// ReactionSummary summarizes emoji reactions on a message.
type ReactionSummary struct {
	Emoji   string `json:"emoji"`
	Count   int    `json:"count"`
	Reacted bool   `json:"reacted"`
}

// MessageDTO represents a chat message or threaded reply.
type MessageDTO struct {
	ID              string            `json:"id"`
	ChannelID       string            `json:"channel_id"`
	AuthorID        *string           `json:"author_id"`
	AuthorUsername  string            `json:"author_username"`
	AuthorName      string            `json:"author_name"`
	ParentMessageID *string           `json:"parent_message_id"`
	Kind            string            `json:"kind"`
	Body            string            `json:"body"`
	Metadata        json.RawMessage   `json:"metadata"`
	ReplyCount      int               `json:"reply_count"`
	Reactions       []ReactionSummary `json:"reactions"`
	IsPinned        bool              `json:"is_pinned"`
	PinnedBy        *string           `json:"pinned_by"`
	PinnedByName    string            `json:"pinned_by_name"`
	PinnedAt        *time.Time        `json:"pinned_at"`
	EditedAt        *time.Time        `json:"edited_at"`
	CreatedAt       time.Time         `json:"created_at"`
}

type channelAccessInfo struct {
	WorkGroupID *string
	Kind        string
	Visibility  string
	Perms       int64
}

func (e *Env) resolveChannelAccess(ctx context.Context, channelID, userID string, isOrgOwner bool) (*channelAccessInfo, error) {
	var info channelAccessInfo
	err := e.Pool.QueryRow(ctx, `
		SELECT work_group_id, kind, visibility FROM channels WHERE id = $1
	`, channelID).Scan(&info.WorkGroupID, &info.Kind, &info.Visibility)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("channel not found")
	}
	if err != nil {
		return nil, err
	}

	if info.Kind == "dm" || info.WorkGroupID == nil {
		var isMem bool
		_ = e.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM channel_members WHERE channel_id = $1 AND user_id = $2)`, channelID, userID).Scan(&isMem)
		if !isMem {
			return nil, rbac.ErrForbidden
		}
		info.Perms = rbac.OpenGroupBaseline | rbac.PermAttachFiles | rbac.PermVideoStream
		return &info, nil
	}

	access, err := rbac.ResolveGroupAccess(ctx, e.Pool, *info.WorkGroupID, userID, isOrgOwner)
	if err != nil {
		return nil, err
	}
	if !rbac.Has(access.Permissions, rbac.PermViewGroup, isOrgOwner) {
		return nil, rbac.ErrForbidden
	}

	if info.Visibility == "private" && !isOrgOwner && !rbac.Has(access.Permissions, rbac.PermAdministrator, isOrgOwner) {
		var allowed bool
		_ = e.Pool.QueryRow(ctx, `
			SELECT (
				EXISTS(SELECT 1 FROM channel_members WHERE channel_id = $1 AND user_id = $2)
				OR EXISTS(
					SELECT 1 FROM channel_roles cr
					JOIN group_memberships gm ON gm.role_id = cr.role_id
					WHERE cr.channel_id = $1 AND gm.work_group_id = $3 AND gm.user_id = $2
				)
			)
		`, channelID, userID, *info.WorkGroupID).Scan(&allowed)
		if !allowed {
			return nil, rbac.ErrForbidden
		}
	}

	info.Perms = access.Permissions
	return &info, nil
}

// ListChannels returns accessible open & private channels in a Work Group plus live voice rosters.
func (e *Env) ListChannels(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	access, err := rbac.ResolveGroupAccess(c.Context(), e.Pool, groupID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(access.Permissions, rbac.PermViewGroup, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions"})
	}
	isGroupAdmin := isOwner || rbac.Has(access.Permissions, rbac.PermAdministrator, isOwner)

	rows, err := e.Pool.Query(c.Context(), `
		SELECT c.id, c.work_group_id, c.kind, c.visibility, c.name, c.topic, c.created_at
		FROM channels c
		LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $2
		WHERE c.work_group_id = $1
		  AND (
		    $3 = TRUE
		    OR c.visibility = 'open'
		    OR cm.user_id IS NOT NULL
		    OR EXISTS(
		      SELECT 1 FROM channel_roles cr
		      JOIN group_memberships gm ON gm.role_id = cr.role_id
		      WHERE cr.channel_id = c.id AND gm.work_group_id = $1 AND gm.user_id = $2
		    )
		  )
		ORDER BY CASE c.kind WHEN 'text' THEN 1 WHEN 'git_feed' THEN 2 ELSE 3 END, c.created_at ASC
	`, groupID, uid, isGroupAdmin)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list channels"})
	}
	defer rows.Close()

	roleMap := map[string][]string{}
	if rRows, rErr := e.Pool.Query(c.Context(), `
		SELECT cr.channel_id::text, cr.role_id::text
		FROM channel_roles cr
		JOIN channels c ON c.id = cr.channel_id
		WHERE c.work_group_id = $1
	`, groupID); rErr == nil {
		for rRows.Next() {
			var cid, rid string
			if rRows.Scan(&cid, &rid) == nil {
				roleMap[cid] = append(roleMap[cid], rid)
			}
		}
		rRows.Close()
	}

	channels := []ChannelDTO{}
	for rows.Next() {
		var ch ChannelDTO
		if err := rows.Scan(&ch.ID, &ch.WorkGroupID, &ch.Kind, &ch.Visibility, &ch.Name, &ch.Topic, &ch.CreatedAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		if rids := roleMap[ch.ID]; len(rids) > 0 {
			ch.AllowedRoleIDs = rids
		}
		if ch.Kind == "voice" && e.Hub != nil {
			ch.VoiceParticipants = e.Hub.VoiceParticipants(ch.ID)
		}
		channels = append(channels, ch)
	}
	return c.JSON(fiber.Map{
		"channels":        channels,
		"online_user_ids": e.onlineUsers(),
	})
}

func (e *Env) onlineUsers() []string {
	if e.Hub == nil {
		return []string{}
	}
	return e.Hub.OnlineUserIDs()
}

// broadcastGroupChannelEvent sends channel lifecycle events while respecting private-channel and private-group boundaries.
func (e *Env) broadcastGroupChannelEvent(
	ctx context.Context,
	groupID, chVisibility, chID, actorID, eventType string,
	payload any,
	explicitMembers []string,
) {
	if e.Hub == nil {
		return
	}
	if chVisibility == "private" {
		recipients := map[string]bool{}
		if actorID != "" {
			recipients[actorID] = true
		}
		for _, mid := range explicitMembers {
			if mid != "" {
				recipients[mid] = true
			}
		}
		// Include members granted access via Discord Roles on this private channel.
		if rmRows, rmErr := e.Pool.Query(ctx, `
			SELECT DISTINCT gm.user_id::text
			FROM channel_roles cr
			JOIN group_memberships gm ON gm.role_id = cr.role_id AND gm.work_group_id = $2
			WHERE cr.channel_id = $1
		`, chID, groupID); rmErr == nil {
			for rmRows.Next() {
				var rmid string
				if rmRows.Scan(&rmid) == nil && rmid != "" {
					recipients[rmid] = true
				}
			}
			rmRows.Close()
		}
		// Include group admins/org owners so admin UIs stay synchronized.
		if aRows, aErr := e.Pool.Query(ctx, `
			SELECT DISTINCT u.id::text FROM users u
			LEFT JOIN group_memberships gm ON gm.user_id = u.id AND gm.work_group_id = $1
			LEFT JOIN roles r ON r.id = gm.role_id
			WHERE u.is_active = TRUE
			  AND (u.is_org_owner = TRUE OR (r.permissions IS NOT NULL AND (r.permissions & $2) <> 0))
		`, groupID, rbac.PermAdministrator|rbac.PermManageGroup); aErr == nil {
			for aRows.Next() {
				var aid string
				if aRows.Scan(&aid) == nil && aid != "" {
					recipients[aid] = true
				}
			}
			aRows.Close()
		}
		for mid := range recipients {
			e.Hub.BroadcastUser(mid, eventType, chID, payload)
		}
		return
	}

	var wgVis string
	_ = e.Pool.QueryRow(ctx, `SELECT visibility FROM work_groups WHERE id = $1`, groupID).Scan(&wgVis)
	if wgVis == "private" {
		if memRows, merr := e.Pool.Query(ctx, `
			SELECT DISTINCT u.id::text FROM users u
			LEFT JOIN group_memberships gm ON gm.user_id = u.id AND gm.work_group_id = $1
			WHERE u.is_active = TRUE AND (gm.user_id IS NOT NULL OR u.is_org_owner = TRUE)
		`, groupID); merr == nil {
			for memRows.Next() {
				var mid string
				if memRows.Scan(&mid) == nil && mid != "" {
					e.Hub.BroadcastUser(mid, eventType, chID, payload)
				}
			}
			memRows.Close()
		}
		return
	}
	e.Hub.BroadcastAll(eventType, payload)
}

// CreateChannel creates an Open or Private text/voice channel inside a Work Group.
func (e *Env) CreateChannel(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageGroup); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Name           string   `json:"name"`
		Kind           string   `json:"kind"`
		Visibility     string   `json:"visibility"`
		Topic          string   `json:"topic"`
		MemberIDs      []string `json:"member_ids"`
		AllowedRoleIDs []string `json:"allowed_role_ids"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "channel name is required"})
	}
	if body.Kind == "" {
		body.Kind = "text"
	}
	switch body.Kind {
	case "text", "voice", "git_feed":
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "kind must be text, voice, or git_feed"})
	}
	if body.Visibility == "" {
		body.Visibility = "open"
	}
	if body.Visibility != "open" && body.Visibility != "private" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "visibility must be open or private"})
	}
	if body.Kind == "text" {
		name = strings.ToLower(strings.ReplaceAll(name, " ", "-"))
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	var ch ChannelDTO
	err = tx.QueryRow(c.Context(), `
		INSERT INTO channels (work_group_id, kind, visibility, name, topic, created_by)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, work_group_id, kind, visibility, name, topic, created_at
	`, groupID, body.Kind, body.Visibility, name, strings.TrimSpace(body.Topic), uid).Scan(
		&ch.ID, &ch.WorkGroupID, &ch.Kind, &ch.Visibility, &ch.Name, &ch.Topic, &ch.CreatedAt,
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create channel"})
	}

	if body.Visibility == "private" {
		seen := map[string]bool{uid: true}
		_, _ = tx.Exec(c.Context(), `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, ch.ID, uid)
		for _, mid := range body.MemberIDs {
			if mid != "" && !seen[mid] {
				seen[mid] = true
				_, _ = tx.Exec(c.Context(), `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, ch.ID, mid)
			}
		}
		seenRoles := map[string]bool{}
		for _, rid := range body.AllowedRoleIDs {
			rid = strings.TrimSpace(rid)
			if rid != "" && !seenRoles[rid] {
				var validRole bool
				if tx.QueryRow(c.Context(), `SELECT EXISTS(SELECT 1 FROM roles WHERE id = $1 AND work_group_id = $2)`, rid, groupID).Scan(&validRole) == nil && validRole {
					seenRoles[rid] = true
					_, _ = tx.Exec(c.Context(), `INSERT INTO channel_roles (channel_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, ch.ID, rid)
					ch.AllowedRoleIDs = append(ch.AllowedRoleIDs, rid)
				}
			}
		}
	}

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "channel.created",
		TargetType:  "channel",
		TargetID:    ch.ID,
		Metadata:    map[string]any{"name": ch.Name, "kind": ch.Kind, "visibility": ch.Visibility},
		IPAddress:   c.IP(),
	})

	e.broadcastGroupChannelEvent(c.Context(), groupID, ch.Visibility, ch.ID, uid, "channel.created", ch, body.MemberIDs)
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"channel": ch})
}

// ListChannelMembers returns member user IDs explicitly assigned to a channel.
func (e *Env) ListChannelMembers(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	channelID := c.Params("channelId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageGroup); err != nil {
		return handleRBACErr(c, err)
	}
	var exists bool
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT EXISTS(SELECT 1 FROM channels WHERE id = $1 AND work_group_id = $2 AND kind <> 'dm')
	`, channelID, groupID).Scan(&exists); err != nil || !exists {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "channel not found in this work group"})
	}
	rows, err := e.Pool.Query(c.Context(), `SELECT user_id::text FROM channel_members WHERE channel_id = $1`, channelID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to load channel members"})
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	roleIDs := []string{}
	if rRows, rErr := e.Pool.Query(c.Context(), `SELECT role_id::text FROM channel_roles WHERE channel_id = $1`, channelID); rErr == nil {
		for rRows.Next() {
			var rid string
			if rRows.Scan(&rid) == nil {
				roleIDs = append(roleIDs, rid)
			}
		}
		rRows.Close()
	}
	return c.JSON(fiber.Map{"member_ids": ids, "role_ids": roleIDs})
}

// UpdateChannel edits a channel or voice room's name, topic, visibility, or private membership.
func (e *Env) UpdateChannel(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	channelID := c.Params("channelId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageGroup); err != nil {
		return handleRBACErr(c, err)
	}

	var cur ChannelDTO
	err := e.Pool.QueryRow(c.Context(), `
		SELECT id, work_group_id, kind, visibility, name, topic, created_at
		FROM channels
		WHERE id = $1 AND work_group_id = $2 AND kind <> 'dm'
	`, channelID, groupID).Scan(&cur.ID, &cur.WorkGroupID, &cur.Kind, &cur.Visibility, &cur.Name, &cur.Topic, &cur.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "channel not found in this work group"})
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}

	var body struct {
		Name           *string   `json:"name"`
		Topic          *string   `json:"topic"`
		Visibility     *string   `json:"visibility"`
		MemberIDs      *[]string `json:"member_ids"`
		AllowedRoleIDs *[]string `json:"allowed_role_ids"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}

	nextName := cur.Name
	if body.Name != nil {
		trimmed := strings.TrimSpace(*body.Name)
		if trimmed == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "channel name cannot be empty"})
		}
		if cur.Kind == "text" {
			trimmed = strings.ToLower(strings.ReplaceAll(trimmed, " ", "-"))
		}
		nextName = trimmed
	}
	nextTopic := cur.Topic
	if body.Topic != nil {
		nextTopic = strings.TrimSpace(*body.Topic)
	}
	nextVis := cur.Visibility
	if body.Visibility != nil {
		v := strings.TrimSpace(*body.Visibility)
		if v != "open" && v != "private" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "visibility must be open or private"})
		}
		nextVis = v
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	var updated ChannelDTO
	if err := tx.QueryRow(c.Context(), `
		UPDATE channels
		SET name = $1, topic = $2, visibility = $3
		WHERE id = $4 AND work_group_id = $5
		RETURNING id, work_group_id, kind, visibility, name, topic, created_at
	`, nextName, nextTopic, nextVis, channelID, groupID).Scan(
		&updated.ID, &updated.WorkGroupID, &updated.Kind, &updated.Visibility, &updated.Name, &updated.Topic, &updated.CreatedAt,
	); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to update channel"})
	}

	memberList := []string{}
	roleList := []string{}
	if nextVis == "private" {
		if body.MemberIDs != nil {
			_, _ = tx.Exec(c.Context(), `DELETE FROM channel_members WHERE channel_id = $1`, channelID)
			seen := map[string]bool{uid: true}
			memberList = append(memberList, uid)
			_, _ = tx.Exec(c.Context(), `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, channelID, uid)
			for _, mid := range *body.MemberIDs {
				if mid != "" && !seen[mid] {
					seen[mid] = true
					memberList = append(memberList, mid)
					_, _ = tx.Exec(c.Context(), `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, channelID, mid)
				}
			}
		} else {
			_, _ = tx.Exec(c.Context(), `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, channelID, uid)
			if rows, rErr := tx.Query(c.Context(), `SELECT user_id::text FROM channel_members WHERE channel_id = $1`, channelID); rErr == nil {
				for rows.Next() {
					var mid string
					if rows.Scan(&mid) == nil && mid != "" {
						memberList = append(memberList, mid)
					}
				}
				rows.Close()
			}
		}
		if body.AllowedRoleIDs != nil {
			_, _ = tx.Exec(c.Context(), `DELETE FROM channel_roles WHERE channel_id = $1`, channelID)
			seenRoles := map[string]bool{}
			for _, rid := range *body.AllowedRoleIDs {
				rid = strings.TrimSpace(rid)
				if rid != "" && !seenRoles[rid] {
					var validRole bool
					if tx.QueryRow(c.Context(), `SELECT EXISTS(SELECT 1 FROM roles WHERE id = $1 AND work_group_id = $2)`, rid, groupID).Scan(&validRole) == nil && validRole {
						seenRoles[rid] = true
						roleList = append(roleList, rid)
						_, _ = tx.Exec(c.Context(), `INSERT INTO channel_roles (channel_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, channelID, rid)
					}
				}
			}
		} else if rows, rErr := tx.Query(c.Context(), `SELECT role_id::text FROM channel_roles WHERE channel_id = $1`, channelID); rErr == nil {
			for rows.Next() {
				var rid string
				if rows.Scan(&rid) == nil && rid != "" {
					roleList = append(roleList, rid)
				}
			}
			rows.Close()
		}
		updated.AllowedRoleIDs = roleList
	}

	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	if updated.Kind == "voice" && e.Hub != nil {
		updated.VoiceParticipants = e.Hub.VoiceParticipants(updated.ID)
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "channel.updated",
		TargetType:  "channel",
		TargetID:    updated.ID,
		Metadata:    map[string]any{"name": updated.Name, "topic": updated.Topic, "visibility": updated.Visibility},
		IPAddress:   c.IP(),
	})

	if cur.Visibility == "open" && updated.Visibility == "private" && e.Hub != nil {
		// Notify users first via group-wide deleted, then re-deliver channel.updated to authorized private members/admins.
		e.broadcastGroupChannelEvent(c.Context(), groupID, "open", updated.ID, uid, "channel.deleted", map[string]any{
			"id":            updated.ID,
			"work_group_id": groupID,
		}, nil)
	}
	e.broadcastGroupChannelEvent(c.Context(), groupID, updated.Visibility, updated.ID, uid, "channel.updated", updated, memberList)
	return c.JSON(fiber.Map{"channel": updated, "member_ids": memberList, "role_ids": roleList})
}

// DeleteChannel permanently deletes a channel or voice room inside a Work Group (guarding the last text channel).
func (e *Env) DeleteChannel(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	channelID := c.Params("channelId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageGroup); err != nil {
		return handleRBACErr(c, err)
	}

	var kind, vis, name string
	err := e.Pool.QueryRow(c.Context(), `
		SELECT kind, visibility, name FROM channels WHERE id = $1 AND work_group_id = $2 AND kind <> 'dm'
	`, channelID, groupID).Scan(&kind, &vis, &name)
	if errors.Is(err, pgx.ErrNoRows) {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "channel not found in this work group"})
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}

	if kind == "text" {
		var textCount int
		if e.Pool.QueryRow(c.Context(), `
			SELECT COUNT(*) FROM channels WHERE work_group_id = $1 AND kind = 'text'
		`, groupID).Scan(&textCount) == nil && textCount <= 1 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "cannot delete the only text channel in a work group"})
		}
	}

	memberIDs := []string{}
	if vis == "private" {
		if mRows, mErr := e.Pool.Query(c.Context(), `SELECT user_id::text FROM channel_members WHERE channel_id = $1`, channelID); mErr == nil {
			for mRows.Next() {
				var mid string
				if mRows.Scan(&mid) == nil && mid != "" {
					memberIDs = append(memberIDs, mid)
				}
			}
			mRows.Close()
		}
	}

	if _, err := e.Pool.Exec(c.Context(), `DELETE FROM channels WHERE id = $1 AND work_group_id = $2`, channelID, groupID); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to delete channel"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: groupID,
		Action:      "channel.deleted",
		TargetType:  "channel",
		TargetID:    channelID,
		Metadata:    map[string]any{"name": name, "kind": kind},
		IPAddress:   c.IP(),
	})

	e.broadcastGroupChannelEvent(c.Context(), groupID, vis, channelID, uid, "channel.deleted", map[string]any{
		"id":            channelID,
		"work_group_id": groupID,
	}, memberIDs)

	return c.JSON(fiber.Map{"deleted": true, "id": channelID})
}

// ManageChannelMember adds or removes a user from a private channel inside the verified Work Group.
func (e *Env) ManageChannelMember(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	groupID := c.Params("groupId")
	channelID := c.Params("channelId")
	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupID, uid, isOwner, rbac.PermManageGroup); err != nil {
		return handleRBACErr(c, err)
	}

	var belongs bool
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT EXISTS(SELECT 1 FROM channels WHERE id = $1 AND work_group_id = $2)
	`, channelID, groupID).Scan(&belongs); err != nil || !belongs {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "channel not found in this work group"})
	}

	var body struct {
		UserID string `json:"user_id"`
		Remove bool   `json:"remove"`
	}
	if err := c.BodyParser(&body); err != nil || body.UserID == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "user_id is required"})
	}

	if body.Remove {
		_, _ = e.Pool.Exec(c.Context(), `DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2`, channelID, body.UserID)
	} else {
		_, _ = e.Pool.Exec(c.Context(), `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, channelID, body.UserID)
	}
	return c.JSON(fiber.Map{"ok": true})
}

// ListDMs lists all 1-on-1 and group direct message conversations ordered by latest activity, with unread counts and read receipts.
func (e *Env) ListDMs(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	rows, err := e.Pool.Query(c.Context(), `
		SELECT c.id, c.kind, c.visibility, c.name, c.topic, c.created_at,
		       COALESCE(ARRAY(SELECT cm2.user_id::text FROM channel_members cm2 WHERE cm2.channel_id = c.id), '{}'),
		       COALESCE(lm.body, ''),
		       COALESCE(lm.author_name, ''),
		       lm.author_id,
		       lm.created_at,
		       COALESCE((
		           SELECT COUNT(*)::int
		           FROM messages mu
		           WHERE mu.channel_id = c.id
		             AND mu.deleted_at IS NULL
		             AND (mu.author_id IS NULL OR mu.author_id <> $1)
		             AND mu.created_at > COALESCE(cr.last_read_at, '1970-01-01'::timestamptz)
		       ), 0) AS unread_count
		FROM channels c
		JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
		LEFT JOIN channel_reads cr ON cr.channel_id = c.id AND cr.user_id = $1
		LEFT JOIN LATERAL (
			SELECT m.body, COALESCE(u.display_name, u.username, '') AS author_name, m.author_id::text AS author_id, m.created_at
			FROM messages m
			LEFT JOIN users u ON u.id = m.author_id
			WHERE m.channel_id = c.id AND m.deleted_at IS NULL
			ORDER BY m.created_at DESC
			LIMIT 1
		) lm ON TRUE
		WHERE c.kind = 'dm'
		ORDER BY COALESCE(lm.created_at, c.created_at) DESC
	`, uid)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list DMs"})
	}
	defer rows.Close()

	dms := []ChannelDTO{}
	dmIDs := []string{}
	for rows.Next() {
		var ch ChannelDTO
		if err := rows.Scan(
			&ch.ID, &ch.Kind, &ch.Visibility, &ch.Name, &ch.Topic, &ch.CreatedAt, &ch.DMUserIDs,
			&ch.LastMessageBody, &ch.LastMessageAuthor, &ch.LastMessageAuthorID, &ch.LastMessageAt, &ch.UnreadCount,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		if e.Hub != nil {
			ch.VoiceParticipants = e.Hub.VoiceParticipants(ch.ID)
		}
		dmIDs = append(dmIDs, ch.ID)
		dms = append(dms, ch)
	}

	if len(dmIDs) > 0 {
		if rrRows, rrErr := e.Pool.Query(c.Context(), `
			SELECT channel_id::text, user_id::text, last_read_at
			FROM channel_reads
			WHERE channel_id = ANY($1::uuid[]) AND user_id <> $2
		`, dmIDs, uid); rrErr == nil {
			receiptMap := map[string][]ChannelReadReceiptDTO{}
			for rrRows.Next() {
				var cid, ruid string
				var ts time.Time
				if rrRows.Scan(&cid, &ruid, &ts) == nil {
					receiptMap[cid] = append(receiptMap[cid], ChannelReadReceiptDTO{
						UserID:     ruid,
						LastReadAt: ts,
					})
				}
			}
			rrRows.Close()
			for i := range dms {
				if rr := receiptMap[dms[i].ID]; len(rr) > 0 {
					dms[i].ReadReceipts = rr
				}
			}
		}
	}

	return c.JSON(fiber.Map{
		"dms":             dms,
		"online_user_ids": e.onlineUsers(),
	})
}

func (e *Env) broadcastDMRead(ctx context.Context, channelID, readerID string, readAt time.Time) {
	if e.Hub == nil || e.Pool == nil {
		return
	}
	payload := map[string]any{
		"channel_id":   channelID,
		"user_id":      readerID,
		"last_read_at": readAt,
	}
	rows, err := e.Pool.Query(ctx, `SELECT user_id::text FROM channel_members WHERE channel_id = $1`, channelID)
	if err != nil {
		return
	}
	defer rows.Close()
	for rows.Next() {
		var mid string
		if rows.Scan(&mid) == nil && mid != "" {
			e.Hub.BroadcastUser(mid, "dm.read", channelID, payload)
		}
	}
}

// MarkChannelRead updates the authenticated user's read timestamp for a channel or DM and broadcasts real-time DM read receipts.
func (e *Env) MarkChannelRead(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	chAccess, err := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	var readAt time.Time
	if err := e.Pool.QueryRow(c.Context(), `
		INSERT INTO channel_reads (channel_id, user_id, last_read_at)
		VALUES ($1, $2, NOW())
		ON CONFLICT (channel_id, user_id) DO UPDATE SET last_read_at = NOW()
		RETURNING last_read_at
	`, channelID, uid).Scan(&readAt); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to mark channel read"})
	}
	if chAccess.Kind == "dm" {
		e.broadcastDMRead(c.Context(), channelID, uid, readAt)
	}
	return c.JSON(fiber.Map{"ok": true, "last_read_at": readAt})
}

// StartDM opens an existing 1-on-1 DM or creates a new 1-on-1 / group DM conversation.
func (e *Env) StartDM(c *fiber.Ctx) error {
	uid, _ := security.CurrentUser(c)
	var body struct {
		UserIDs []string `json:"user_ids"`
		Name    string   `json:"name"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}

	seen := map[string]bool{uid: true}
	members := []string{uid}
	for _, id := range body.UserIDs {
		if id != "" && !seen[id] {
			seen[id] = true
			members = append(members, id)
		}
	}
	if len(members) < 2 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "select at least one teammate"})
	}

	// Reuse existing 1-on-1 DM if one already exists between these 2 users.
	if len(members) == 2 {
		var existingID string
		err := e.Pool.QueryRow(c.Context(), `
			SELECT c.id
			FROM channels c
			JOIN channel_members m1 ON m1.channel_id = c.id AND m1.user_id = $1
			JOIN channel_members m2 ON m2.channel_id = c.id AND m2.user_id = $2
			WHERE c.kind = 'dm'
			  AND (SELECT COUNT(*) FROM channel_members cm WHERE cm.channel_id = c.id) = 2
			LIMIT 1
		`, members[0], members[1]).Scan(&existingID)
		if err == nil && existingID != "" {
			return c.JSON(fiber.Map{"channel_id": existingID, "existing": true})
		}
	}

	name := strings.TrimSpace(body.Name)
	if name == "" {
		name = "Direct Message"
	}

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	var dmID string
	if err := tx.QueryRow(c.Context(), `
		INSERT INTO channels (kind, visibility, name, created_by)
		VALUES ('dm', 'private', $1, $2)
		RETURNING id
	`, name, uid).Scan(&dmID); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create DM"})
	}
	for _, m := range members {
		if _, err := tx.Exec(c.Context(), `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2)`, dmID, m); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid participant user id"})
		}
	}
	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	if e.Hub != nil {
		dmDTO := ChannelDTO{
			ID:         dmID,
			Kind:       "dm",
			Visibility: "private",
			Name:       name,
			DMUserIDs:  members,
			CreatedAt:  time.Now().UTC(),
		}
		for _, mid := range members {
			e.Hub.BroadcastUser(mid, "dm.created", dmID, dmDTO)
		}
	}

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"channel_id": dmID, "existing": false})
}

// ListMessages returns channel messages (or threaded replies), with optional ?before=, ?q=, ?kind=, and ?pinned=1 filters.
func (e *Env) ListMessages(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	chAccess, err := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	parentID := strings.TrimSpace(c.Query("parent_id"))
	beforeRaw := strings.TrimSpace(c.Query("before"))
	queryText := strings.TrimSpace(c.Query("q"))
	kindFilter := strings.TrimSpace(c.Query("kind"))
	pinnedOnly := c.Query("pinned") == "1" || strings.EqualFold(c.Query("pinned"), "true")

	var beforePtr *time.Time
	if beforeRaw != "" {
		if parsed, err := time.Parse(time.RFC3339Nano, beforeRaw); err == nil {
			beforePtr = &parsed
		}
	}
	var searchPattern string
	if queryText != "" {
		searchPattern = "%" + queryText + "%"
	}

	rows, err := e.Pool.Query(c.Context(), `
		SELECT id, channel_id, author_id, author_username, author_name,
		       parent_message_id, kind, body, metadata_json, reply_count,
		       is_pinned, pinned_by, pinned_by_name, pinned_at,
		       edited_at, created_at
		FROM (
			SELECT m.id, m.channel_id, m.author_id, COALESCE(u.username, 'system') AS author_username,
			       COALESCE(u.display_name, 'System') AS author_name, m.parent_message_id, m.kind,
			       m.body, m.metadata_json,
			       (SELECT COUNT(*) FROM messages r WHERE r.parent_message_id = m.id AND r.deleted_at IS NULL) AS reply_count,
			       m.is_pinned, m.pinned_by, COALESCE(pu.display_name, '') AS pinned_by_name, m.pinned_at,
			       m.edited_at, m.created_at
			FROM messages m
			LEFT JOIN users u ON u.id = m.author_id
			LEFT JOIN users pu ON pu.id = m.pinned_by
			WHERE m.channel_id = $1 AND m.deleted_at IS NULL
			  AND (($2 = '' AND ($6 = TRUE OR $4 <> '' OR $5 <> '' OR m.parent_message_id IS NULL)) OR m.parent_message_id::text = $2)
			  AND ($3::timestamptz IS NULL OR m.created_at < $3::timestamptz)
			  AND ($4 = '' OR m.body ILIKE $4 OR COALESCE(u.display_name, '') ILIKE $4 OR COALESCE(u.username, '') ILIKE $4 OR m.metadata_json::text ILIKE $4)
			  AND ($5 = '' OR m.kind = $5)
			  AND ($6 = FALSE OR m.is_pinned = TRUE)
			ORDER BY CASE WHEN $6 THEN m.pinned_at ELSE m.created_at END DESC NULLS LAST, m.created_at DESC
			LIMIT 100
		) latest
		ORDER BY CASE WHEN $6 THEN 0 ELSE 1 END ASC,
		         CASE WHEN $6 THEN pinned_at END DESC NULLS LAST,
		         created_at ASC
	`, channelID, parentID, beforePtr, searchPattern, kindFilter, pinnedOnly)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list messages"})
	}
	defer rows.Close()

	msgs := []MessageDTO{}
	msgIDs := []string{}
	for rows.Next() {
		var m MessageDTO
		if err := rows.Scan(
			&m.ID, &m.ChannelID, &m.AuthorID, &m.AuthorUsername, &m.AuthorName,
			&m.ParentMessageID, &m.Kind, &m.Body, &m.Metadata, &m.ReplyCount,
			&m.IsPinned, &m.PinnedBy, &m.PinnedByName, &m.PinnedAt,
			&m.EditedAt, &m.CreatedAt,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		m.Reactions = []ReactionSummary{}
		msgs = append(msgs, m)
		msgIDs = append(msgIDs, m.ID)
	}

	if len(msgIDs) > 0 {
		rRows, rErr := e.Pool.Query(c.Context(), `
			SELECT message_id, emoji, COUNT(*), BOOL_OR(user_id = $2)
			FROM message_reactions
			WHERE message_id = ANY($1::uuid[])
			GROUP BY message_id, emoji
		`, msgIDs, uid)
		if rErr == nil {
			byMsg := map[string][]ReactionSummary{}
			for rRows.Next() {
				var mid, emoji string
				var cnt int
				var reacted bool
				if rRows.Scan(&mid, &emoji, &cnt, &reacted) == nil {
					byMsg[mid] = append(byMsg[mid], ReactionSummary{Emoji: emoji, Count: cnt, Reacted: reacted})
				}
			}
			rRows.Close()
			for i := range msgs {
				if r, ok := byMsg[msgs[i].ID]; ok {
					msgs[i].Reactions = r
				}
			}
		}
	}

	resp := fiber.Map{"messages": msgs}
	if chAccess.Kind == "dm" {
		readReceipts := []ChannelReadReceiptDTO{}
		if rrRows, rrErr := e.Pool.Query(c.Context(), `
			SELECT user_id::text, last_read_at
			FROM channel_reads
			WHERE channel_id = $1 AND user_id <> $2
		`, channelID, uid); rrErr == nil {
			for rrRows.Next() {
				var rr ChannelReadReceiptDTO
				if rrRows.Scan(&rr.UserID, &rr.LastReadAt) == nil {
					readReceipts = append(readReceipts, rr)
				}
			}
			rrRows.Close()
		}
		resp["read_receipts"] = readReceipts
	}

	return c.JSON(resp)
}

// SendMessage posts a new message or threaded reply, notifies @mentioned users, and broadcasts over WebSockets.
func (e *Env) SendMessage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	chAccess, err := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(chAccess.Perms, rbac.PermSendMessages, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions to send messages"})
	}

	var body struct {
		Body            string          `json:"body"`
		ParentMessageID *string         `json:"parent_message_id"`
		Kind            string          `json:"kind"`
		Metadata        json.RawMessage `json:"metadata"`
		Pin             bool            `json:"pin"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}
	text := strings.TrimSpace(body.Body)
	if text == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "message body cannot be empty"})
	}
	if body.Kind == "" {
		body.Kind = "text"
	}
	switch body.Kind {
	case "text", "system", "git_event", "asset_share":
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid message kind"})
	}
	meta := body.Metadata
	if len(meta) == 0 {
		meta = json.RawMessage("{}")
	}

	var m MessageDTO
	if body.Pin {
		err = e.Pool.QueryRow(c.Context(), `
			INSERT INTO messages (channel_id, author_id, parent_message_id, kind, body, metadata_json, is_pinned, pinned_by, pinned_at)
			VALUES ($1, $2, $3, $4, $5, $6::jsonb, TRUE, $2, NOW())
			RETURNING id, channel_id, author_id, parent_message_id, kind, body, metadata_json, is_pinned, pinned_by, pinned_at, edited_at, created_at
		`, channelID, uid, body.ParentMessageID, body.Kind, text, meta).Scan(
			&m.ID, &m.ChannelID, &m.AuthorID, &m.ParentMessageID, &m.Kind, &m.Body, &m.Metadata,
			&m.IsPinned, &m.PinnedBy, &m.PinnedAt, &m.EditedAt, &m.CreatedAt,
		)
	} else {
		err = e.Pool.QueryRow(c.Context(), `
			INSERT INTO messages (channel_id, author_id, parent_message_id, kind, body, metadata_json)
			VALUES ($1, $2, $3, $4, $5, $6::jsonb)
			RETURNING id, channel_id, author_id, parent_message_id, kind, body, metadata_json, is_pinned, pinned_by, pinned_at, edited_at, created_at
		`, channelID, uid, body.ParentMessageID, body.Kind, text, meta).Scan(
			&m.ID, &m.ChannelID, &m.AuthorID, &m.ParentMessageID, &m.Kind, &m.Body, &m.Metadata,
			&m.IsPinned, &m.PinnedBy, &m.PinnedAt, &m.EditedAt, &m.CreatedAt,
		)
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to send message"})
	}
	_ = e.Pool.QueryRow(c.Context(), `SELECT username, display_name FROM users WHERE id = $1`, uid).Scan(&m.AuthorUsername, &m.AuthorName)
	if m.IsPinned {
		m.PinnedByName = m.AuthorName
	}
	m.Reactions = []ReactionSummary{}

	// Notify any @mentioned usernames (DB + instant WebSocket push)
	matches := mentionRe.FindAllStringSubmatch(text, -1)
	notified := map[string]bool{uid: true}
	for _, match := range matches {
		uname := strings.ToLower(match[1])
		var targetUID string
		if e.Pool.QueryRow(c.Context(), `SELECT id FROM users WHERE username = $1 AND is_active = TRUE`, uname).Scan(&targetUID) == nil {
			if !notified[targetUID] {
				notified[targetUID] = true
				nTitle := fmt.Sprintf("@%s mentioned you", m.AuthorUsername)
				nLink := fmt.Sprintf("/channels/%s", channelID)
				var nID string
				var nCreated time.Time
				if err := e.Pool.QueryRow(c.Context(), `
					INSERT INTO notifications (user_id, kind, title, body, link)
					VALUES ($1, 'mention', $2, $3, $4)
					RETURNING id, created_at
				`, targetUID, nTitle, text, nLink).Scan(&nID, &nCreated); err == nil && e.Hub != nil {
					e.Hub.BroadcastUser(targetUID, "notification.created", "", map[string]any{
						"id":         nID,
						"kind":       "mention",
						"title":      nTitle,
						"body":       text,
						"link":       nLink,
						"read_at":    nil,
						"created_at": nCreated,
					})
				}
			}
		}
	}

	_, _ = e.Pool.Exec(c.Context(), `
		INSERT INTO channel_reads (channel_id, user_id, last_read_at)
		VALUES ($1, $2, NOW())
		ON CONFLICT (channel_id, user_id) DO UPDATE SET last_read_at = NOW()
	`, channelID, uid)

	if e.Hub != nil {
		e.Hub.BroadcastChannel(channelID, "message.created", m)
		if chAccess.Kind == "dm" {
			if dRows, dErr := e.Pool.Query(c.Context(), `
				SELECT user_id::text FROM channel_members WHERE channel_id = $1
			`, channelID); dErr == nil {
				for dRows.Next() {
					var mid string
					if dRows.Scan(&mid) == nil && mid != "" {
						e.Hub.BroadcastUser(mid, "dm.message", channelID, m)
					}
				}
				dRows.Close()
			}
		}
	}
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"message": m})
}

// EditMessage updates an existing message authored by the current user.
func (e *Env) EditMessage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	messageID := c.Params("messageId")
	if _, err := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Body string `json:"body"`
	}
	if err := c.BodyParser(&body); err != nil || strings.TrimSpace(body.Body) == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "message body required"})
	}

	var editedAt time.Time
	err := e.Pool.QueryRow(c.Context(), `
		UPDATE messages SET body = $3, edited_at = NOW()
		WHERE id = $1 AND channel_id = $2 AND author_id = $4 AND deleted_at IS NULL
		RETURNING edited_at
	`, messageID, channelID, strings.TrimSpace(body.Body), uid).Scan(&editedAt)
	if err != nil {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "message not found or not editable"})
	}

	if e.Hub != nil {
		e.Hub.BroadcastChannel(channelID, "message.updated", map[string]any{
			"id":        messageID,
			"body":      strings.TrimSpace(body.Body),
			"edited_at": editedAt,
		})
	}
	return c.JSON(fiber.Map{"ok": true, "edited_at": editedAt})
}

// DeleteMessage soft-deletes a message (allowed for message author or group admin/owner).
func (e *Env) DeleteMessage(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	messageID := c.Params("messageId")
	chAccess, err := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	canModerate := isOwner || rbac.Has(chAccess.Perms, rbac.PermManageGroup, isOwner)

	cmd, err := e.Pool.Exec(c.Context(), `
		UPDATE messages SET deleted_at = NOW()
		WHERE id = $1 AND channel_id = $2 AND deleted_at IS NULL
		  AND ($3 = TRUE OR author_id = $4)
	`, messageID, channelID, canModerate, uid)
	if err != nil || cmd.RowsAffected() == 0 {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "message not found or cannot delete"})
	}

	if e.Hub != nil {
		e.Hub.BroadcastChannel(channelID, "message.deleted", map[string]any{
			"id": messageID,
		})
	}
	return c.JSON(fiber.Map{"deleted": true})
}

// ToggleReaction adds or removes an emoji reaction on a message and broadcasts the updated counts.
func (e *Env) ToggleReaction(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	messageID := c.Params("messageId")
	if _, err := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner); err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		Emoji string `json:"emoji"`
	}
	if err := c.BodyParser(&body); err != nil || strings.TrimSpace(body.Emoji) == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "emoji is required"})
	}
	emoji := strings.TrimSpace(body.Emoji)

	var deleted bool
	cmd, err := e.Pool.Exec(c.Context(), `
		DELETE FROM message_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3
	`, messageID, uid, emoji)
	if err == nil && cmd.RowsAffected() > 0 {
		deleted = true
	} else {
		_, err = e.Pool.Exec(c.Context(), `
			INSERT INTO message_reactions (message_id, user_id, emoji) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING
		`, messageID, uid, emoji)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid message"})
		}
	}

	var total int
	_ = e.Pool.QueryRow(c.Context(), `SELECT COUNT(*) FROM message_reactions WHERE message_id = $1 AND emoji = $2`, messageID, emoji).Scan(&total)

	if e.Hub != nil {
		e.Hub.BroadcastChannel(channelID, "reaction.toggled", map[string]any{
			"message_id": messageID,
			"emoji":      emoji,
			"count":      total,
			"user_id":    uid,
			"reacted":    !deleted,
		})
	}
	return c.JSON(fiber.Map{"emoji": emoji, "count": total, "reacted": !deleted})
}

// ToggleMessagePin pins or unpins a message, shared task, or file inside the channel and broadcasts over WebSocket.
func (e *Env) ToggleMessagePin(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	messageID := c.Params("messageId")
	chAccess, err := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !isOwner && !rbac.Has(chAccess.Perms, rbac.PermSendMessages, isOwner) && !rbac.Has(chAccess.Perms, rbac.PermManageGroup, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "insufficient permissions to pin messages"})
	}

	var req struct {
		Pinned *bool `json:"pinned"`
	}
	_ = c.BodyParser(&req)

	var currentPinned bool
	if err := e.Pool.QueryRow(c.Context(), `
		SELECT is_pinned FROM messages WHERE id = $1 AND channel_id = $2 AND deleted_at IS NULL
	`, messageID, channelID).Scan(&currentPinned); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "message not found"})
	}

	nextPinned := !currentPinned
	if req.Pinned != nil {
		nextPinned = *req.Pinned
	}

	var pinnedBy *string
	var pinnedAt *time.Time
	var pinnedByName string
	if nextPinned {
		err = e.Pool.QueryRow(c.Context(), `
			UPDATE messages
			SET is_pinned = TRUE, pinned_by = $3, pinned_at = NOW()
			WHERE id = $1 AND channel_id = $2 AND deleted_at IS NULL
			RETURNING pinned_by, pinned_at
		`, messageID, channelID, uid).Scan(&pinnedBy, &pinnedAt)
		if err == nil {
			_ = e.Pool.QueryRow(c.Context(), `SELECT display_name FROM users WHERE id = $1`, uid).Scan(&pinnedByName)
		}
	} else {
		_, err = e.Pool.Exec(c.Context(), `
			UPDATE messages
			SET is_pinned = FALSE, pinned_by = NULL, pinned_at = NULL
			WHERE id = $1 AND channel_id = $2 AND deleted_at IS NULL
		`, messageID, channelID)
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to update pin state"})
	}

	wgID := ""
	if chAccess.WorkGroupID != nil {
		wgID = *chAccess.WorkGroupID
	}
	actionName := "message.unpinned"
	if nextPinned {
		actionName = "message.pinned"
	}
	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:     uid,
		WorkGroupID: wgID,
		Action:      actionName,
		TargetType:  "message",
		TargetID:    messageID,
		IPAddress:   c.IP(),
	})

	payload := map[string]any{
		"id":             messageID,
		"is_pinned":      nextPinned,
		"pinned_by":      pinnedBy,
		"pinned_by_name": pinnedByName,
		"pinned_at":      pinnedAt,
	}
	if e.Hub != nil {
		e.Hub.BroadcastChannel(channelID, "message.pinned", payload)
	}
	return c.JSON(payload)
}

// HandleWebSocket upgrades authenticated client connections with Ping/Pong keepalive and read/write deadlines.
func (e *Env) HandleWebSocket(c *websocket.Conn) {
	uid, _ := c.Locals(security.LocalUserIDKey).(string)
	uname, _ := c.Locals("ws_username").(string)
	dname, _ := c.Locals("ws_display_name").(string)
	isOwner, _ := c.Locals(security.LocalIsOrgOwnerKey).(bool)

	const (
		pongWait   = 65 * time.Second
		pingPeriod = 30 * time.Second
		writeWait  = 10 * time.Second
	)

	_ = c.SetReadDeadline(time.Now().Add(pongWait))
	c.SetPongHandler(func(string) error {
		return c.SetReadDeadline(time.Now().Add(pongWait))
	})

	client := &ws.Client{
		UserID:      uid,
		Username:    uname,
		DisplayName: dname,
		Send:        make(chan []byte, 64),
	}
	e.Hub.Register(client)
	defer e.Hub.Unregister(client)

	done := make(chan struct{})
	go func() {
		defer close(done)
		pingTicker := time.NewTicker(pingPeriod)
		defer pingTicker.Stop()
		for {
			select {
			case msg, ok := <-client.Send:
				if !ok {
					return
				}
				_ = c.SetWriteDeadline(time.Now().Add(writeWait))
				if err := c.WriteMessage(websocket.TextMessage, msg); err != nil {
					return
				}
			case <-pingTicker.C:
				_ = c.SetWriteDeadline(time.Now().Add(writeWait))
				if err := c.WriteControl(websocket.PingMessage, []byte("ping"), time.Now().Add(writeWait)); err != nil {
					return
				}
			}
		}
	}()

	for {
		_, raw, err := c.ReadMessage()
		if err != nil {
			break
		}
		_ = c.SetReadDeadline(time.Now().Add(pongWait))
		var cmd struct {
			Action    string `json:"action"` // "subscribe", "unsubscribe", "typing", "stop_typing", "page_join", "page_update", "page_leave"
			ChannelID string `json:"channel_id"`
			PageID    string `json:"page_id"`
			Typing    *bool  `json:"typing"`
			Editing   *bool  `json:"editing"`
			Section   string `json:"section"`
			Color     string `json:"color"`
		}
		if json.Unmarshal(raw, &cmd) != nil {
			continue
		}
		if cmd.Action == "page_join" || cmd.Action == "page_update" || cmd.Action == "page_leave" {
			if cmd.PageID == "" {
				continue
			}
			displayName := strings.TrimSpace(dname)
			if displayName == "" {
				displayName = uname
			}
			section := strings.TrimSpace(cmd.Section)
			if len(section) > 64 {
				section = section[:64]
			}
			color := strings.TrimSpace(cmd.Color)
			if len(color) > 24 {
				color = ""
			}
			if cmd.Action == "page_leave" {
				e.Hub.LeavePage(client, cmd.PageID)
				continue
			}
			if !e.resolvePageViewAccess(context.Background(), cmd.PageID, uid, isOwner) {
				continue
			}
			isEditing := cmd.Editing != nil && *cmd.Editing
			ed := ws.PageEditor{
				UserID:      uid,
				Username:    uname,
				DisplayName: displayName,
				Color:       color,
				Editing:     isEditing,
				Section:     section,
			}
			if cmd.Action == "page_join" {
				e.Hub.JoinPage(client, cmd.PageID, ed)
			} else {
				e.Hub.UpdatePageState(client, cmd.PageID, ed)
			}
			continue
		}
		if cmd.ChannelID == "" {
			continue
		}
		switch cmd.Action {
		case "subscribe":
			if _, err := e.resolveChannelAccess(context.Background(), cmd.ChannelID, uid, isOwner); err == nil {
				e.Hub.Subscribe(client, cmd.ChannelID)
			}
		case "unsubscribe":
			e.Hub.Unsubscribe(client, cmd.ChannelID)
		case "typing", "stop_typing":
			if chAccess, err := e.resolveChannelAccess(context.Background(), cmd.ChannelID, uid, isOwner); err == nil {
				isTyping := cmd.Action == "typing" && (cmd.Typing == nil || *cmd.Typing)
				displayName := strings.TrimSpace(dname)
				if displayName == "" {
					displayName = uname
				}
				payload := map[string]any{
					"channel_id":   cmd.ChannelID,
					"user_id":      uid,
					"username":     uname,
					"display_name": displayName,
					"is_typing":    isTyping,
				}
				e.Hub.BroadcastChannel(cmd.ChannelID, "typing", payload)
				if chAccess.Kind == "dm" {
					if mRows, mErr := e.Pool.Query(context.Background(), `
						SELECT user_id::text FROM channel_members WHERE channel_id = $1
					`, cmd.ChannelID); mErr == nil {
						for mRows.Next() {
							var mid string
							if mRows.Scan(&mid) == nil && mid != "" && mid != uid {
								e.Hub.BroadcastUser(mid, "dm.typing", cmd.ChannelID, payload)
							}
						}
						mRows.Close()
					}
				}
			}
		}
	}
	<-done
}

// WebSocketAuthMiddleware validates ?token=<access_jwt> before upgrading the HTTP request to WebSocket.
func (e *Env) WebSocketAuthMiddleware() fiber.Handler {
	return func(c *fiber.Ctx) error {
		if !websocket.IsWebSocketUpgrade(c) {
			return fiber.ErrUpgradeRequired
		}
		token := strings.TrimSpace(c.Query("token"))
		if token == "" {
			auth := strings.TrimSpace(c.Get("Authorization"))
			if strings.HasPrefix(auth, "Bearer ") {
				token = strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
			}
		}
		claims, err := security.ParseToken(e.Config.JWTSecret, token, "access")
		if err != nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid websocket token"})
		}
		if e.Blocklist != nil && e.Blocklist.IsRevoked(claims.UserID) {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "user revoked"})
		}

		var uname, dname string
		var isActive bool
		if err := e.Pool.QueryRow(c.Context(), `
			SELECT username, display_name, is_active FROM users WHERE id = $1
		`, claims.UserID).Scan(&uname, &dname, &isActive); err != nil || !isActive {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "user inactive"})
		}

		c.Locals(security.LocalUserIDKey, claims.UserID)
		c.Locals(security.LocalIsOrgOwnerKey, claims.IsOrgOwner)
		c.Locals("ws_username", uname)
		c.Locals("ws_display_name", dname)
		return c.Next()
	}
}
