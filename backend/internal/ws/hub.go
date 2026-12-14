package ws

import (
	"encoding/json"
	"sync"
)

// Envelope is the JSON structure sent over WebSocket connections.
type Envelope struct {
	Type      string `json:"type"`
	ChannelID string `json:"channel_id,omitempty"`
	Payload   any    `json:"payload,omitempty"`
}

// VoiceParticipant describes an active participant sitting in a drop-in voice/video room.
type VoiceParticipant struct {
	UserID      string `json:"user_id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	MicMuted    bool   `json:"mic_muted"`
	CameraOn    bool   `json:"camera_on"`
	ScreenOn    bool   `json:"screen_on"`
}

// Client represents a single connected browser WebSocket session.
type Client struct {
	UserID      string
	Username    string
	DisplayName string
	Send        chan []byte
	done        chan struct{}
	closeOnce   sync.Once
	channels    map[string]bool
}

func (c *Client) ensureInit() {
	if c.channels == nil {
		c.channels = make(map[string]bool)
	}
	if c.done == nil {
		c.done = make(chan struct{})
	}
}

func (c *Client) sendNonBlocking(data []byte) {
	if c.done == nil {
		select {
		case c.Send <- data:
		default:
		}
		return
	}
	select {
	case <-c.done:
	case c.Send <- data:
	default:
	}
}

// Hub manages active WebSocket clients, channel subscriptions, and live voice room rosters.
type Hub struct {
	mu       sync.RWMutex
	clients  map[*Client]bool
	byUser   map[string]map[*Client]bool
	byChan   map[string]map[*Client]bool
	voice    map[string]map[string]VoiceParticipant // channelID -> userID -> participant
}

// NewHub constructs an initialized real-time Hub.
func NewHub() *Hub {
	return &Hub{
		clients: make(map[*Client]bool),
		byUser:  make(map[string]map[*Client]bool),
		byChan:  make(map[string]map[*Client]bool),
		voice:   make(map[string]map[string]VoiceParticipant),
	}
}

// Register adds a WebSocket client and broadcasts online presence.
func (h *Hub) Register(c *Client) {
	c.ensureInit()
	h.mu.Lock()
	h.clients[c] = true
	if h.byUser[c.UserID] == nil {
		h.byUser[c.UserID] = make(map[*Client]bool)
	}
	wasOffline := len(h.byUser[c.UserID]) == 0
	h.byUser[c.UserID][c] = true
	h.mu.Unlock()

	if wasOffline {
		h.BroadcastAll("presence.updated", map[string]any{
			"user_id": c.UserID,
			"online":  true,
		})
	}
}

// Unregister cleans up subscriptions, voice rooms (if last tab closed), and presence.
func (h *Hub) Unregister(c *Client) {
	h.mu.Lock()
	delete(h.clients, c)
	for chID := range c.channels {
		if set := h.byChan[chID]; set != nil {
			delete(set, c)
			if len(set) == 0 {
				delete(h.byChan, chID)
			}
		}
	}
	userGone := false
	if set := h.byUser[c.UserID]; set != nil {
		delete(set, c)
		if len(set) == 0 {
			delete(h.byUser, c.UserID)
			userGone = true
		}
	}

	var leftVoiceChannels []string
	if userGone {
		for chID, roster := range h.voice {
			if _, ok := roster[c.UserID]; ok {
				delete(roster, c.UserID)
				if len(roster) == 0 {
					delete(h.voice, chID)
				}
				leftVoiceChannels = append(leftVoiceChannels, chID)
			}
		}
	}
	c.closeOnce.Do(func() {
		if c.done != nil {
			close(c.done)
		}
		close(c.Send)
	})
	h.mu.Unlock()

	if userGone {
		h.BroadcastAll("presence.updated", map[string]any{
			"user_id": c.UserID,
			"online":  false,
		})
	}
	for _, chID := range leftVoiceChannels {
		h.BroadcastVoiceRoster(chID, nil)
	}
}

// Subscribe attaches a client to receive real-time events for a channel.
func (h *Hub) Subscribe(c *Client, channelID string) {
	if channelID == "" {
		return
	}
	h.mu.Lock()
	c.channels[channelID] = true
	if h.byChan[channelID] == nil {
		h.byChan[channelID] = make(map[*Client]bool)
	}
	h.byChan[channelID][c] = true
	h.mu.Unlock()
}

// Unsubscribe removes a client from a channel subscription.
func (h *Hub) Unsubscribe(c *Client, channelID string) {
	h.mu.Lock()
	delete(c.channels, channelID)
	if set := h.byChan[channelID]; set != nil {
		delete(set, c)
		if len(set) == 0 {
			delete(h.byChan, channelID)
		}
	}
	h.mu.Unlock()
}

// BroadcastChannel sends an event to every client subscribed to channelID.
func (h *Hub) BroadcastChannel(channelID, eventType string, payload any) {
	data, err := json.Marshal(Envelope{
		Type:      eventType,
		ChannelID: channelID,
		Payload:   payload,
	})
	if err != nil {
		return
	}
	h.mu.RLock()
	targets := h.byChan[channelID]
	for c := range targets {
		c.sendNonBlocking(data)
	}
	h.mu.RUnlock()
}

// BroadcastUser sends an event to all open tabs/devices of a specific user (e.g., DM notifications).
func (h *Hub) BroadcastUser(userID, eventType, channelID string, payload any) {
	data, err := json.Marshal(Envelope{
		Type:      eventType,
		ChannelID: channelID,
		Payload:   payload,
	})
	if err != nil {
		return
	}
	h.mu.RLock()
	targets := h.byUser[userID]
	for c := range targets {
		c.sendNonBlocking(data)
	}
	h.mu.RUnlock()
}

// BroadcastAll pushes workspace-wide updates (presence, voice channel roster).
func (h *Hub) BroadcastAll(eventType string, payload any) {
	data, err := json.Marshal(Envelope{
		Type:    eventType,
		Payload: payload,
	})
	if err != nil {
		return
	}
	h.mu.RLock()
	for c := range h.clients {
		c.sendNonBlocking(data)
	}
	h.mu.RUnlock()
}

// OnlineUserIDs returns the set of currently connected user IDs.
func (h *Hub) OnlineUserIDs() []string {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := make([]string, 0, len(h.byUser))
	for uid := range h.byUser {
		out = append(out, uid)
	}
	return out
}

// JoinVoice adds or updates a participant in a drop-in voice room.
func (h *Hub) JoinVoice(channelID string, p VoiceParticipant, privateRecipientIDs []string) {
	h.mu.Lock()
	if h.voice[channelID] == nil {
		h.voice[channelID] = make(map[string]VoiceParticipant)
	}
	h.voice[channelID][p.UserID] = p
	h.mu.Unlock()
	h.BroadcastVoiceRoster(channelID, privateRecipientIDs)
}

// LeaveVoice removes a participant from a voice room and notifies allowed recipients.
func (h *Hub) LeaveVoice(channelID, userID string, privateRecipientIDs []string) {
	h.mu.Lock()
	if roster := h.voice[channelID]; roster != nil {
		delete(roster, userID)
		if len(roster) == 0 {
			delete(h.voice, channelID)
		}
	}
	h.mu.Unlock()
	h.BroadcastVoiceRoster(channelID, privateRecipientIDs)
}

// VoiceParticipants returns the current list of participants inside a voice channel.
func (h *Hub) VoiceParticipants(channelID string) []VoiceParticipant {
	h.mu.RLock()
	defer h.mu.RUnlock()
	roster := h.voice[channelID]
	out := make([]VoiceParticipant, 0, len(roster))
	for _, p := range roster {
		out = append(out, p)
	}
	return out
}

// BroadcastVoiceRoster pushes updated voice channel membership only to permitted users when private, or all when open.
func (h *Hub) BroadcastVoiceRoster(channelID string, privateRecipientIDs []string) {
	payload := map[string]any{
		"channel_id":   channelID,
		"participants": h.VoiceParticipants(channelID),
	}
	if len(privateRecipientIDs) > 0 {
		for _, uid := range privateRecipientIDs {
			h.BroadcastUser(uid, "voice.roster_updated", channelID, payload)
		}
		return
	}
	h.BroadcastAll("voice.roster_updated", payload)
}
