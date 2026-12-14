package handlers

import (
	"context"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
	"github.com/nexus-collab/backend/internal/ws"
)

// LiveKitVideoGrant maps directly to LiveKit's official VideoGrant JWT claim payload.
type LiveKitVideoGrant struct {
	Room              string   `json:"room"`
	RoomJoin          bool     `json:"roomJoin"`
	CanPublish        bool     `json:"canPublish"`
	CanSubscribe      bool     `json:"canSubscribe"`
	CanPublishData    bool     `json:"canPublishData"`
	CanPublishSources []string `json:"canPublishSources,omitempty"`
}

// LiveKitClaims defines the signed HS256 JWT token accepted by LiveKit server.
type LiveKitClaims struct {
	Name  string            `json:"name,omitempty"`
	Video LiveKitVideoGrant `json:"video"`
	jwt.RegisteredClaims
}

// GenerateLiveKitToken signs a standard LiveKit VideoGrant JWT for audio, video, and screen sharing.
func GenerateLiveKitToken(apiKey, apiSecret, roomName, userID, displayName string, canVideoAndScreen bool) (string, error) {
	sources := []string{"microphone"}
	if canVideoAndScreen {
		sources = append(sources, "camera", "screen_share", "screen_share_audio")
	}
	now := time.Now().UTC()
	claims := LiveKitClaims{
		Name: displayName,
		Video: LiveKitVideoGrant{
			Room:              roomName,
			RoomJoin:          true,
			CanPublish:        true,
			CanSubscribe:      true,
			CanPublishData:    true,
			CanPublishSources: sources,
		},
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    apiKey,
			Subject:   userID,
			NotBefore: jwt.NewNumericDate(now.Add(-5 * time.Second)),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(2 * time.Hour)),
		},
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return tok.SignedString([]byte(apiSecret))
}

func (e *Env) privateChannelRecipients(ctx context.Context, channelID string, info *channelAccessInfo) []string {
	if info == nil || info.Visibility != "private" {
		return nil
	}
	out := []string{}
	rows, err := e.Pool.Query(ctx, `SELECT user_id::text FROM channel_members WHERE channel_id = $1`, channelID)
	if err == nil {
		for rows.Next() {
			var uid string
			if rows.Scan(&uid) == nil {
				out = append(out, uid)
			}
		}
		rows.Close()
	}
	return out
}

// JoinVoiceChannel verifies voice/video permissions, returns a LiveKit room token, and updates the live sidebar roster.
func (e *Env) JoinVoiceChannel(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	chAccess, err := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}
	if !rbac.Has(chAccess.Perms, rbac.PermVoiceConnect, isOwner) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "missing voice room permission"})
	}
	canVideo := rbac.Has(chAccess.Perms, rbac.PermVideoStream, isOwner)

	var uname, dname string
	if err := e.Pool.QueryRow(c.Context(), `SELECT username, display_name FROM users WHERE id = $1`, uid).Scan(&uname, &dname); err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "user not found"})
	}

	roomName := "nexus-ch-" + channelID
	token, err := GenerateLiveKitToken(e.Config.LiveKitAPIKey, e.Config.LiveKitAPISecret, roomName, uid, dname, canVideo)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to sign livekit token"})
	}

	if e.Hub != nil {
		recipients := e.privateChannelRecipients(c.Context(), channelID, chAccess)
		e.Hub.JoinVoice(channelID, ws.VoiceParticipant{
			UserID:      uid,
			Username:    uname,
			DisplayName: dname,
		}, recipients)
	}

	return c.JSON(fiber.Map{
		"livekit_url":      e.Config.LiveKitURL,
		"room_name":        roomName,
		"token":            token,
		"can_video_screen": canVideo,
	})
}

// UpdateVoiceState updates mic/camera/screen indicators in the sidebar voice roster after checking channel access.
func (e *Env) UpdateVoiceState(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	chAccess, err := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner)
	if err != nil {
		return handleRBACErr(c, err)
	}

	var body struct {
		MicMuted bool `json:"mic_muted"`
		CameraOn bool `json:"camera_on"`
		ScreenOn bool `json:"screen_on"`
	}
	if err := c.BodyParser(&body); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid body"})
	}

	var uname, dname string
	_ = e.Pool.QueryRow(c.Context(), `SELECT username, display_name FROM users WHERE id = $1`, uid).Scan(&uname, &dname)

	if e.Hub != nil {
		recipients := e.privateChannelRecipients(c.Context(), channelID, chAccess)
		e.Hub.JoinVoice(channelID, ws.VoiceParticipant{
			UserID:      uid,
			Username:    uname,
			DisplayName: dname,
			MicMuted:    body.MicMuted,
			CameraOn:    body.CameraOn,
			ScreenOn:    body.ScreenOn,
		}, recipients)
	}
	return c.JSON(fiber.Map{"ok": true})
}

// LeaveVoiceChannel removes the user from the voice room roster and broadcasts the change.
func (e *Env) LeaveVoiceChannel(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	channelID := c.Params("channelId")
	chAccess, _ := e.resolveChannelAccess(c.Context(), channelID, uid, isOwner)
	if e.Hub != nil {
		recipients := e.privateChannelRecipients(c.Context(), channelID, chAccess)
		e.Hub.LeaveVoice(channelID, uid, recipients)
	}
	return c.JSON(fiber.Map{"left": true})
}
