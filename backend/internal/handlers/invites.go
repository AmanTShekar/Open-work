package handlers

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5"
	"github.com/nexus-collab/backend/internal/audit"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

const inviteCodeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"

var orgSlugRe = regexp.MustCompile(`[^a-z0-9]+`)

// OrganizationDTO represents the top-level company/organization profile and registration policy.
type OrganizationDTO struct {
	ID               string    `json:"id"`
	Name             string    `json:"name"`
	Slug             string    `json:"slug"`
	Description      string    `json:"description"`
	Industry         string    `json:"industry"`
	TeamSize         string    `json:"team_size"`
	AccentColor      string    `json:"accent_color"`
	RegistrationMode string    `json:"registration_mode"`
	DefaultGroupID   *string   `json:"default_group_id"`
	OwnerID          *string   `json:"owner_id,omitempty"`
	CreatedAt        time.Time `json:"created_at"`
}

// OrgInviteDTO describes a shareable or email-bound invite link.
type OrgInviteDTO struct {
	ID            string     `json:"id"`
	Code          string     `json:"code"`
	InviteURL     string     `json:"invite_url"`
	WorkGroupID   *string    `json:"work_group_id"`
	WorkGroupName string     `json:"work_group_name"`
	RoleID        *string    `json:"role_id"`
	RoleName      string     `json:"role_name"`
	RoleColor     string     `json:"role_color"`
	Email         string     `json:"email"`
	Note          string     `json:"note"`
	ChannelIDs    []string   `json:"channel_ids"`
	MaxUses       int        `json:"max_uses"`
	UseCount      int        `json:"use_count"`
	ExpiresAt     *time.Time `json:"expires_at"`
	EmailStatus   string     `json:"email_status"`
	EmailError    string     `json:"email_error,omitempty"`
	CreatedBy     *string    `json:"created_by,omitempty"`
	CreatedByName string     `json:"created_by_name"`
	RevokedAt     *time.Time `json:"revoked_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
}

type inviteRecord struct {
	ID             string
	Code           string
	OrganizationID *string
	WorkGroupID    *string
	RoleID         *string
	Email          string
	ChannelIDs     []string
	MaxUses        int
	UseCount       int
	ExpiresAt      *time.Time
	RevokedAt      *time.Time
}

func generateInviteCode(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}) (string, error) {
	maxIdx := big.NewInt(int64(len(inviteCodeAlphabet)))
	for attempt := 0; attempt < 20; attempt++ {
		buf := make([]byte, 8)
		for i := range buf {
			n, err := rand.Int(rand.Reader, maxIdx)
			if err != nil {
				return "", err
			}
			buf[i] = inviteCodeAlphabet[n.Int64()]
		}
		code := "OW-" + string(buf[:4]) + "-" + string(buf[4:])
		var exists bool
		if err := q.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM org_invites WHERE code = $1)`, code).Scan(&exists); err == nil && !exists {
			return code, nil
		}
	}
	return "", errors.New("could not allocate unique invite code")
}

func normalizeOrgSlug(raw, fallback string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		s = strings.ToLower(strings.TrimSpace(fallback))
	}
	s = strings.ReplaceAll(s, " ", "-")
	s = strings.Trim(orgSlugRe.ReplaceAllString(s, "-"), "-")
	if s == "" {
		return "openwork"
	}
	return s
}

func (e *Env) buildInviteURL(code string) string {
	base := strings.TrimRight(e.Config.FrontendOrigin, "/")
	if base == "" {
		base = "http://localhost:3000"
	}
	return base + "/invite/" + strings.ToUpper(strings.TrimSpace(code))
}

func (e *Env) fetchPrimaryOrganization(ctx context.Context) (*OrganizationDTO, error) {
	var o OrganizationDTO
	err := e.Pool.QueryRow(ctx, `
		SELECT id, name, slug, description, industry, team_size, accent_color, registration_mode, default_group_id, owner_id, created_at
		FROM organizations
		ORDER BY created_at ASC
		LIMIT 1
	`).Scan(&o.ID, &o.Name, &o.Slug, &o.Description, &o.Industry, &o.TeamSize, &o.AccentColor, &o.RegistrationMode, &o.DefaultGroupID, &o.OwnerID, &o.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &o, nil
}

// GetAuthBootstrap returns public setup state (setup vs invite_only vs open) and organization branding.
func (e *Env) GetAuthBootstrap(c *fiber.Ctx) error {
	var userCount int
	if err := e.Pool.QueryRow(c.Context(), `SELECT COUNT(*) FROM users`).Scan(&userCount); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	initialized := userCount > 0

	org, err := e.fetchPrimaryOrganization(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to load organization state"})
	}

	regMode := "setup"
	if initialized {
		if org != nil {
			regMode = org.RegistrationMode
		} else {
			regMode = "open"
		}
	}

	var pubOrg any = nil
	if org != nil {
		pubOrg = fiber.Map{
			"id":                org.ID,
			"name":              org.Name,
			"slug":              org.Slug,
			"description":       org.Description,
			"industry":          org.Industry,
			"team_size":         org.TeamSize,
			"accent_color":      org.AccentColor,
			"registration_mode": org.RegistrationMode,
		}
	}

	smtpCfg, _, reqVerify := e.resolveRuntimeSMTP(c.Context())

	return c.JSON(fiber.Map{
		"initialized":                initialized,
		"has_organization":           org != nil,
		"registration_mode":          regMode,
		"smtp_configured":            smtpCfg.Configured(),
		"require_email_verification": reqVerify,
		"organization":               pubOrg,
	})
}

// GetOrganization returns the organization configuration for authenticated workspace members.
func (e *Env) GetOrganization(c *fiber.Ctx) error {
	org, err := e.fetchPrimaryOrganization(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to fetch organization"})
	}
	smtpCfg, _, reqVerify := e.resolveRuntimeSMTP(c.Context())
	return c.JSON(fiber.Map{
		"has_organization":           org != nil,
		"organization":               org,
		"smtp_configured":            smtpCfg.Configured(),
		"require_email_verification": reqVerify,
	})
}

// UpsertOrganization lets the Organization Owner create or update organization identity and signup policy.
func (e *Env) UpsertOrganization(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)
	if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "only the organization owner can configure organization settings"})
	}

	var body struct {
		Name             string  `json:"name"`
		Slug             string  `json:"slug"`
		Description      string  `json:"description"`
		Industry         string  `json:"industry"`
		TeamSize         string  `json:"team_size"`
		AccentColor      string  `json:"accent_color"`
		RegistrationMode string  `json:"registration_mode"`
		DefaultGroupID   *string `json:"default_group_id"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	name := strings.TrimSpace(body.Name)
	if name == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "organization name is required"})
	}
	slug := normalizeOrgSlug(body.Slug, name)
	accent, ok := validateHexColor(body.AccentColor, "#6366f1")
	if !ok {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "accent_color must be a hex color like #6366f1"})
	}
	regMode := strings.ToLower(strings.TrimSpace(body.RegistrationMode))
	if regMode == "" {
		regMode = "invite_only"
	}
	if regMode != "invite_only" && regMode != "open" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "registration_mode must be invite_only or open"})
	}
	industry := strings.TrimSpace(body.Industry)
	if industry == "" {
		industry = "Engineering & Product"
	}
	teamSize := strings.TrimSpace(body.TeamSize)
	if teamSize == "" {
		teamSize = "1-10"
	}

	var defaultGroupID *string
	if body.DefaultGroupID != nil && strings.TrimSpace(*body.DefaultGroupID) != "" {
		gid := strings.TrimSpace(*body.DefaultGroupID)
		var exists bool
		if err := e.Pool.QueryRow(c.Context(), `SELECT EXISTS(SELECT 1 FROM work_groups WHERE id = $1 AND archived_at IS NULL)`, gid).Scan(&exists); err != nil || !exists {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid default_group_id"})
		}
		defaultGroupID = &gid
	}

	existing, err := e.fetchPrimaryOrganization(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}

	var org OrganizationDTO
	if existing == nil {
		if defaultGroupID == nil {
			var fallbackGID string
			if e.Pool.QueryRow(c.Context(), `SELECT id FROM work_groups WHERE archived_at IS NULL ORDER BY created_at ASC LIMIT 1`).Scan(&fallbackGID) == nil {
				defaultGroupID = &fallbackGID
			}
		}
		err = e.Pool.QueryRow(c.Context(), `
			INSERT INTO organizations (name, slug, description, industry, team_size, accent_color, registration_mode, default_group_id, owner_id)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			RETURNING id, name, slug, description, industry, team_size, accent_color, registration_mode, default_group_id, owner_id, created_at
		`, name, slug, strings.TrimSpace(body.Description), industry, teamSize, accent, regMode, defaultGroupID, actorID).Scan(
			&org.ID, &org.Name, &org.Slug, &org.Description, &org.Industry, &org.TeamSize, &org.AccentColor, &org.RegistrationMode, &org.DefaultGroupID, &org.OwnerID, &org.CreatedAt,
		)
	} else {
		if defaultGroupID == nil {
			defaultGroupID = existing.DefaultGroupID
		}
		err = e.Pool.QueryRow(c.Context(), `
			UPDATE organizations
			SET name = $2, slug = $3, description = $4, industry = $5, team_size = $6, accent_color = $7, registration_mode = $8, default_group_id = $9, updated_at = NOW()
			WHERE id = $1
			RETURNING id, name, slug, description, industry, team_size, accent_color, registration_mode, default_group_id, owner_id, created_at
		`, existing.ID, name, slug, strings.TrimSpace(body.Description), industry, teamSize, accent, regMode, defaultGroupID).Scan(
			&org.ID, &org.Name, &org.Slug, &org.Description, &org.Industry, &org.TeamSize, &org.AccentColor, &org.RegistrationMode, &org.DefaultGroupID, &org.OwnerID, &org.CreatedAt,
		)
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to save organization"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    actorID,
		Action:     "organization.updated",
		TargetType: "organization",
		TargetID:   org.ID,
		Metadata:   map[string]any{"name": org.Name, "registration_mode": org.RegistrationMode},
		IPAddress:  c.IP(),
	})

	return c.JSON(fiber.Map{"organization": org})
}

func validateAndLoadInviteTx(ctx context.Context, tx pgx.Tx, rawCode string) (*inviteRecord, error) {
	code := strings.ToUpper(strings.TrimSpace(rawCode))
	if code == "" {
		return nil, errors.New("invite code is required")
	}
	var rec inviteRecord
	var channelsRaw []byte
	err := tx.QueryRow(ctx, `
		SELECT id, code, organization_id, work_group_id, role_id, email, channel_ids, max_uses, use_count, expires_at, revoked_at
		FROM org_invites
		WHERE code = $1
		FOR UPDATE
	`, code).Scan(
		&rec.ID, &rec.Code, &rec.OrganizationID, &rec.WorkGroupID, &rec.RoleID, &rec.Email, &channelsRaw, &rec.MaxUses, &rec.UseCount, &rec.ExpiresAt, &rec.RevokedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("invite link or code was not found")
	}
	if err != nil {
		return nil, err
	}
	if rec.RevokedAt != nil {
		return nil, errors.New("this invite has been revoked")
	}
	if rec.ExpiresAt != nil && time.Now().UTC().After(*rec.ExpiresAt) {
		return nil, errors.New("this invite link has expired")
	}
	if rec.MaxUses > 0 && rec.UseCount >= rec.MaxUses {
		return nil, errors.New("this invite link has reached its maximum uses")
	}
	_ = json.Unmarshal(channelsRaw, &rec.ChannelIDs)
	return &rec, nil
}

func applyInviteToUserTx(ctx context.Context, tx pgx.Tx, rec *inviteRecord, userID, userEmail string) error {
	if rec.Email != "" && !strings.EqualFold(strings.TrimSpace(rec.Email), strings.TrimSpace(userEmail)) {
		return fmt.Errorf("this invite is restricted to %s", rec.Email)
	}
	if _, err := tx.Exec(ctx, `UPDATE org_invites SET use_count = use_count + 1 WHERE id = $1`, rec.ID); err != nil {
		return err
	}

	targetGroupID := ""
	if rec.WorkGroupID != nil {
		targetGroupID = *rec.WorkGroupID
	} else {
		_ = tx.QueryRow(ctx, `SELECT id FROM work_groups WHERE archived_at IS NULL ORDER BY created_at ASC LIMIT 1`).Scan(&targetGroupID)
	}
	if targetGroupID == "" {
		return nil
	}

	targetRoleID := ""
	if rec.RoleID != nil && *rec.RoleID != "" {
		var valid bool
		_ = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM roles WHERE id = $1 AND work_group_id = $2)`, *rec.RoleID, targetGroupID).Scan(&valid)
		if valid {
			targetRoleID = *rec.RoleID
		}
	}
	if targetRoleID == "" {
		_ = tx.QueryRow(ctx, `
			SELECT id FROM roles WHERE work_group_id = $1 ORDER BY is_default DESC, position ASC LIMIT 1
		`, targetGroupID).Scan(&targetRoleID)
	}
	if targetRoleID != "" {
		if _, err := tx.Exec(ctx, `
			INSERT INTO group_memberships (work_group_id, user_id, role_id)
			VALUES ($1, $2, $3)
			ON CONFLICT (work_group_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id
		`, targetGroupID, userID, targetRoleID); err != nil {
			return err
		}
	}

	for _, chID := range rec.ChannelIDs {
		chID = strings.TrimSpace(chID)
		if chID == "" {
			continue
		}
		var belongs bool
		if tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM channels WHERE id = $1 AND work_group_id = $2 AND kind <> 'dm')`, chID, targetGroupID).Scan(&belongs) == nil && belongs {
			_, _ = tx.Exec(ctx, `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, chID, userID)
		}
	}
	return nil
}

// PreviewInvite returns public metadata for an invite link (/invite/OW-XXXX-XXXX) without requiring auth.
func (e *Env) PreviewInvite(c *fiber.Ctx) error {
	code := strings.ToUpper(strings.TrimSpace(c.Params("code")))
	if code == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invite code required"})
	}

	var (
		invID, invCode, email, orgName, orgSlug, accent, wgName, roleName, roleColor, inviterName string
		wgID, roleID                                                                              *string
		maxUses, useCount                                                                         int
		expiresAt, revokedAt                                                                      *time.Time
	)
	err := e.Pool.QueryRow(c.Context(), `
		SELECT oi.id, oi.code, oi.email, oi.work_group_id, oi.role_id, oi.max_uses, oi.use_count, oi.expires_at, oi.revoked_at,
		       COALESCE(o.name, 'OpenWork'), COALESCE(o.slug, 'openwork'), COALESCE(o.accent_color, '#6366f1'),
		       COALESCE(wg.name, ''), COALESCE(r.name, ''), COALESCE(r.color, '#6366f1'), COALESCE(u.display_name, 'Workspace Admin')
		FROM org_invites oi
		LEFT JOIN organizations o ON o.id = oi.organization_id
		LEFT JOIN work_groups wg ON wg.id = oi.work_group_id
		LEFT JOIN roles r ON r.id = oi.role_id
		LEFT JOIN users u ON u.id = oi.created_by
		WHERE oi.code = $1
	`, code).Scan(
		&invID, &invCode, &email, &wgID, &roleID, &maxUses, &useCount, &expiresAt, &revokedAt,
		&orgName, &orgSlug, &accent, &wgName, &roleName, &roleColor, &inviterName,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"valid": false, "reason": "Invite link was not found."})
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}

	valid := true
	reason := ""
	if revokedAt != nil {
		valid = false
		reason = "This invite has been revoked."
	} else if expiresAt != nil && time.Now().UTC().After(*expiresAt) {
		valid = false
		reason = "This invite link has expired."
	} else if maxUses > 0 && useCount >= maxUses {
		valid = false
		reason = "This invite link has reached its maximum uses."
	}

	return c.JSON(fiber.Map{
		"valid":             valid,
		"reason":            reason,
		"code":              invCode,
		"organization_name": orgName,
		"organization_slug": orgSlug,
		"accent_color":      accent,
		"work_group_id":     wgID,
		"work_group_name":   wgName,
		"role_id":           roleID,
		"role_name":         roleName,
		"role_color":        roleColor,
		"invited_by":        inviterName,
		"locked_email":      email,
		"expires_at":        expiresAt,
		"max_uses":          maxUses,
		"use_count":         useCount,
	})
}

// CreateInvites generates one reusable copyable link OR batch email-locked invites and optionally sends SMTP emails.
func (e *Env) CreateInvites(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)

	var body struct {
		WorkGroupID  string   `json:"work_group_id"`
		RoleID       string   `json:"role_id"`
		ChannelIDs   []string `json:"channel_ids"`
		Email        string   `json:"email"`
		Emails       []string `json:"emails"`
		Note         string   `json:"note"`
		MaxUses      int      `json:"max_uses"`
		ExpiresHours int      `json:"expires_hours"`
		SendEmail    bool     `json:"send_email"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
	}

	org, _ := e.fetchPrimaryOrganization(c.Context())
	targetGroupID := strings.TrimSpace(body.WorkGroupID)
	if targetGroupID == "" && org != nil && org.DefaultGroupID != nil {
		targetGroupID = *org.DefaultGroupID
	}
	if targetGroupID == "" {
		_ = e.Pool.QueryRow(c.Context(), `SELECT id FROM work_groups WHERE archived_at IS NULL ORDER BY created_at ASC LIMIT 1`).Scan(&targetGroupID)
	}
	if targetGroupID == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "create a Work Group before creating invites"})
	}

	if err := rbac.RequireGroupPerm(c.Context(), e.Pool, targetGroupID, actorID, isOwner, rbac.PermManageUsers); err != nil {
		return handleRBACErr(c, err)
	}

	var wgName string
	if err := e.Pool.QueryRow(c.Context(), `SELECT name FROM work_groups WHERE id = $1 AND archived_at IS NULL`, targetGroupID).Scan(&wgName); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "work group not found"})
	}

	targetRoleID := strings.TrimSpace(body.RoleID)
	var roleName, roleColor string
	if targetRoleID != "" {
		if err := e.Pool.QueryRow(c.Context(), `SELECT name, color FROM roles WHERE id = $1 AND work_group_id = $2`, targetRoleID, targetGroupID).Scan(&roleName, &roleColor); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "selected role does not belong to target work group"})
		}
	} else {
		_ = e.Pool.QueryRow(c.Context(), `
			SELECT id, name, color FROM roles WHERE work_group_id = $1 ORDER BY is_default DESC, position ASC LIMIT 1
		`, targetGroupID).Scan(&targetRoleID, &roleName, &roleColor)
	}

	var inviterName string
	_ = e.Pool.QueryRow(c.Context(), `SELECT display_name FROM users WHERE id = $1`, actorID).Scan(&inviterName)
	if inviterName == "" {
		inviterName = "Workspace Owner"
	}

	emailSet := map[string]bool{}
	targetEmails := []string{}
	addEmail := func(raw string) {
		for _, part := range strings.FieldsFunc(raw, func(r rune) bool { return r == ',' || r == ';' || r == '\n' || r == '\r' }) {
			em := strings.ToLower(strings.TrimSpace(part))
			if em != "" && !emailSet[em] {
				emailSet[em] = true
				targetEmails = append(targetEmails, em)
			}
		}
	}
	addEmail(body.Email)
	for _, em := range body.Emails {
		addEmail(em)
	}
	for i, rawEm := range targetEmails {
		normEm, err := validateEmailSyntax(rawEm)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": fmt.Sprintf("invalid email address (%s): %s", rawEm, err.Error())})
		}
		targetEmails[i] = normEm
	}
	if len(targetEmails) == 0 {
		targetEmails = []string{""}
	}

	smtpCfg, _, _ := e.resolveRuntimeSMTP(c.Context())

	var orgIDPtr *string
	orgName := "OpenWork"
	if org != nil {
		orgIDPtr = &org.ID
		orgName = org.Name
	}

	cleanChannels := make([]string, 0, len(body.ChannelIDs))
	for _, cid := range body.ChannelIDs {
		cid = strings.TrimSpace(cid)
		if cid != "" {
			cleanChannels = append(cleanChannels, cid)
		}
	}
	channelsJSON, _ := json.Marshal(cleanChannels)

	var expiresAt *time.Time
	if body.ExpiresHours > 0 {
		t := time.Now().UTC().Add(time.Duration(body.ExpiresHours) * time.Hour)
		expiresAt = &t
	}

	created := make([]OrgInviteDTO, 0, len(targetEmails))
	for _, em := range targetEmails {
		code, err := generateInviteCode(c.Context(), e.Pool)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to generate invite code"})
		}
		maxUses := body.MaxUses
		if em != "" && maxUses == 0 {
			maxUses = 1
		}
		emailStatus := "link_only"
		emailErr := ""
		inviteURL := e.buildInviteURL(code)
		if em != "" {
			if body.SendEmail {
				if smtpCfg.Configured() {
					if serr := sendInviteEmailWithSMTP(smtpCfg, em, orgName, wgName, roleName, inviterName, inviteURL, body.Note); serr != nil {
						emailStatus = "failed"
						emailErr = serr.Error()
					} else {
						emailStatus = "sent"
					}
				} else {
					emailStatus = "manual"
				}
			} else {
				emailStatus = "manual"
			}
		}

		var rolePtr *string
		if targetRoleID != "" {
			rolePtr = &targetRoleID
		}

		var invID string
		var createdAt time.Time
		if err := e.Pool.QueryRow(c.Context(), `
			INSERT INTO org_invites (code, organization_id, work_group_id, role_id, email, note, channel_ids, max_uses, expires_at, email_status, email_error, created_by)
			VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12)
			RETURNING id, created_at
		`, code, orgIDPtr, targetGroupID, rolePtr, em, strings.TrimSpace(body.Note), channelsJSON, maxUses, expiresAt, emailStatus, emailErr, actorID).Scan(&invID, &createdAt); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to create invite"})
		}

		_ = audit.Log(c.Context(), e.Pool, audit.Entry{
			ActorID:     actorID,
			WorkGroupID: targetGroupID,
			Action:      "invite.created",
			TargetType:  "org_invite",
			TargetID:    invID,
			Metadata:    map[string]any{"code": code, "email": em, "role": roleName, "email_status": emailStatus},
			IPAddress:   c.IP(),
		})

		wgCopy := targetGroupID
		created = append(created, OrgInviteDTO{
			ID:            invID,
			Code:          code,
			InviteURL:     inviteURL,
			WorkGroupID:   &wgCopy,
			WorkGroupName: wgName,
			RoleID:        rolePtr,
			RoleName:      roleName,
			RoleColor:     roleColor,
			Email:         em,
			Note:          strings.TrimSpace(body.Note),
			ChannelIDs:    cleanChannels,
			MaxUses:       maxUses,
			UseCount:      0,
			ExpiresAt:     expiresAt,
			EmailStatus:   emailStatus,
			EmailError:    emailErr,
			CreatedBy:     &actorID,
			CreatedByName: inviterName,
			CreatedAt:     createdAt,
		})
	}

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{
		"invites":         created,
		"smtp_configured": smtpCfg.Configured(),
	})
}

// ListInvites returns active and historical invites visible to the Organization Owner or Group Admin.
func (e *Env) ListInvites(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)
	groupFilter := strings.TrimSpace(c.Query("work_group_id"))
	if !isOwner {
		if groupFilter == "" {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "work_group_id is required for non-owners"})
		}
		if err := rbac.RequireGroupPerm(c.Context(), e.Pool, groupFilter, actorID, isOwner, rbac.PermManageUsers); err != nil {
			return handleRBACErr(c, err)
		}
	}

	var rows pgx.Rows
	var err error
	if groupFilter != "" {
		rows, err = e.Pool.Query(c.Context(), `
			SELECT oi.id, oi.code, oi.work_group_id, COALESCE(wg.name, ''), oi.role_id, COALESCE(r.name, ''), COALESCE(r.color, '#6366f1'),
			       oi.email, oi.note, oi.channel_ids, oi.max_uses, oi.use_count, oi.expires_at, oi.email_status, oi.email_error,
			       oi.created_by, COALESCE(u.display_name, 'Workspace Admin'), oi.revoked_at, oi.created_at
			FROM org_invites oi
			LEFT JOIN work_groups wg ON wg.id = oi.work_group_id
			LEFT JOIN roles r ON r.id = oi.role_id
			LEFT JOIN users u ON u.id = oi.created_by
			WHERE oi.work_group_id = $1
			ORDER BY oi.created_at DESC
			LIMIT 150
		`, groupFilter)
	} else {
		rows, err = e.Pool.Query(c.Context(), `
			SELECT oi.id, oi.code, oi.work_group_id, COALESCE(wg.name, ''), oi.role_id, COALESCE(r.name, ''), COALESCE(r.color, '#6366f1'),
			       oi.email, oi.note, oi.channel_ids, oi.max_uses, oi.use_count, oi.expires_at, oi.email_status, oi.email_error,
			       oi.created_by, COALESCE(u.display_name, 'Workspace Admin'), oi.revoked_at, oi.created_at
			FROM org_invites oi
			LEFT JOIN work_groups wg ON wg.id = oi.work_group_id
			LEFT JOIN roles r ON r.id = oi.role_id
			LEFT JOIN users u ON u.id = oi.created_by
			ORDER BY oi.created_at DESC
			LIMIT 150
		`)
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to list invites"})
	}
	defer rows.Close()

	list := []OrgInviteDTO{}
	for rows.Next() {
		var d OrgInviteDTO
		var chRaw []byte
		if err := rows.Scan(
			&d.ID, &d.Code, &d.WorkGroupID, &d.WorkGroupName, &d.RoleID, &d.RoleName, &d.RoleColor,
			&d.Email, &d.Note, &chRaw, &d.MaxUses, &d.UseCount, &d.ExpiresAt, &d.EmailStatus, &d.EmailError,
			&d.CreatedBy, &d.CreatedByName, &d.RevokedAt, &d.CreatedAt,
		); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "scan error"})
		}
		_ = json.Unmarshal(chRaw, &d.ChannelIDs)
		if d.ChannelIDs == nil {
			d.ChannelIDs = []string{}
		}
		d.InviteURL = e.buildInviteURL(d.Code)
		list = append(list, d)
	}
	smtpCfg, _, _ := e.resolveRuntimeSMTP(c.Context())
	return c.JSON(fiber.Map{
		"invites":         list,
		"smtp_configured": smtpCfg.Configured(),
	})
}

// ResendInvite re-sends an email-targeted invite if SMTP is configured and returns the fresh link.
func (e *Env) ResendInvite(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)
	inviteID := c.Params("inviteId")

	var code, email, note, wgName, roleName, orgName, inviterName string
	var wgID *string
	err := e.Pool.QueryRow(c.Context(), `
		SELECT oi.code, oi.email, oi.note, oi.work_group_id, COALESCE(wg.name, ''), COALESCE(r.name, ''), COALESCE(o.name, 'OpenWork'), COALESCE(u.display_name, 'Workspace Admin')
		FROM org_invites oi
		LEFT JOIN work_groups wg ON wg.id = oi.work_group_id
		LEFT JOIN roles r ON r.id = oi.role_id
		LEFT JOIN organizations o ON o.id = oi.organization_id
		LEFT JOIN users u ON u.id = $2
		WHERE oi.id = $1 AND oi.revoked_at IS NULL
	`, inviteID, actorID).Scan(&code, &email, &note, &wgID, &wgName, &roleName, &orgName, &inviterName)
	if errors.Is(err, pgx.ErrNoRows) {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "active invite not found"})
	}
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	if !isOwner && wgID != nil {
		if err := rbac.RequireGroupPerm(c.Context(), e.Pool, *wgID, actorID, isOwner, rbac.PermManageUsers); err != nil {
			return handleRBACErr(c, err)
		}
	} else if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "forbidden"})
	}

	inviteURL := e.buildInviteURL(code)
	if email == "" {
		return c.JSON(fiber.Map{"email_status": "link_only", "invite_url": inviteURL})
	}
	smtpCfg, _, _ := e.resolveRuntimeSMTP(c.Context())
	if !smtpCfg.Configured() {
		_, _ = e.Pool.Exec(c.Context(), `UPDATE org_invites SET email_status = 'manual', email_error = '' WHERE id = $1`, inviteID)
		return c.JSON(fiber.Map{"email_status": "manual", "invite_url": inviteURL, "smtp_configured": false})
	}
	if serr := sendInviteEmailWithSMTP(smtpCfg, email, orgName, wgName, roleName, inviterName, inviteURL, note); serr != nil {
		_, _ = e.Pool.Exec(c.Context(), `UPDATE org_invites SET email_status = 'failed', email_error = $2 WHERE id = $1`, inviteID, serr.Error())
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": serr.Error(), "email_status": "failed", "invite_url": inviteURL})
	}
	_, _ = e.Pool.Exec(c.Context(), `UPDATE org_invites SET email_status = 'sent', email_error = '' WHERE id = $1`, inviteID)
	return c.JSON(fiber.Map{"email_status": "sent", "invite_url": inviteURL, "smtp_configured": true})
}

// RevokeInvite invalidates an invite link immediately.
func (e *Env) RevokeInvite(c *fiber.Ctx) error {
	actorID, isOwner := security.CurrentUser(c)
	inviteID := c.Params("inviteId")
	var wgID *string
	err := e.Pool.QueryRow(c.Context(), `SELECT work_group_id FROM org_invites WHERE id = $1`, inviteID).Scan(&wgID)
	if errors.Is(err, pgx.ErrNoRows) {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "invite not found"})
	}
	if !isOwner && wgID != nil {
		if err := rbac.RequireGroupPerm(c.Context(), e.Pool, *wgID, actorID, isOwner, rbac.PermManageUsers); err != nil {
			return handleRBACErr(c, err)
		}
	} else if !isOwner {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "forbidden"})
	}

	_, _ = e.Pool.Exec(c.Context(), `UPDATE org_invites SET revoked_at = NOW() WHERE id = $1`, inviteID)
	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    actorID,
		Action:     "invite.revoked",
		TargetType: "org_invite",
		TargetID:   inviteID,
		IPAddress:  c.IP(),
	})
	return c.JSON(fiber.Map{"revoked": true})
}

// AcceptInvite lets an authenticated user join a Work Group and assigned Role via an invite code.
func (e *Env) AcceptInvite(c *fiber.Ctx) error {
	actorID, _ := security.CurrentUser(c)
	var body struct {
		Code string `json:"code"`
	}
	if err := c.BodyParser(&body); err != nil || strings.TrimSpace(body.Code) == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invite code is required"})
	}

	var userEmail string
	_ = e.Pool.QueryRow(c.Context(), `SELECT email FROM users WHERE id = $1`, actorID).Scan(&userEmail)

	tx, err := e.Pool.Begin(c.Context())
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database error"})
	}
	defer func() { _ = tx.Rollback(c.Context()) }()

	rec, err := validateAndLoadInviteTx(c.Context(), tx, body.Code)
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	if err := applyInviteToUserTx(c.Context(), tx, rec, actorID, userEmail); err != nil {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": err.Error()})
	}
	if err := tx.Commit(c.Context()); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "commit failed"})
	}

	_ = audit.Log(c.Context(), e.Pool, audit.Entry{
		ActorID:    actorID,
		Action:     "invite.accepted",
		TargetType: "org_invite",
		TargetID:   rec.ID,
		Metadata:   map[string]any{"code": rec.Code, "work_group_id": rec.WorkGroupID},
		IPAddress:  c.IP(),
	})

	return c.JSON(fiber.Map{
		"joined":        true,
		"work_group_id": rec.WorkGroupID,
	})
}
