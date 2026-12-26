package ws

import (
	"encoding/json"
	"sort"
	"sync"
	"time"
)

// Envelope is the JSON structure sent over WebSocket connections.
type Envelope struct {
	Type      string `json:"type"`
	ChannelID string `json:"channel_id,omitempty"`
	Payload   any    `json:"payload,omitempty"`
}

// PageEditor describes a live viewer or active editor inside a doc or spreadsheet.
type PageEditor struct {
	UserID      string `json:"user_id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Color       string `json:"color"`
	Editing     bool   `json:"editing"`
	Section     string `json:"section,omitempty"`
	UpdatedAt   int64  `json:"updated_at"`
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
	pages       map[string]bool
}

func (c *Client) ensureInit() {
	if c.channels == nil {
		c.channels = make(map[string]bool)
	}
	if c.pages == nil {
		c.pages = make(map[string]bool)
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

// Hub manages active WebSocket clients, channel subscriptions, live voice rooms, and live doc/sheet presence.
type Hub struct {
	mu      sync.RWMutex
	clients map[*Client]bool
	byUser  map[string]map[*Client]bool
	byChan  map[string]map[*Client]bool
	byPage  map[string]map[*Client]bool
	pages   map[string]map[string]PageEditor // pageID -> userID -> PageEditor
	voice   map[string]map[string]VoiceParticipant
}

// NewHub constructs an initialized real-time Hub.
func NewHub() *Hub {
	return &Hub{
		clients: make(map[*Client]bool),
		byUser:  make(map[string]map[*Client]bool),
		byChan:  make(map[string]map[*Client]bool),
		byPage:  make(map[string]map[*Client]bool),
		pages:   make(map[string]map[string]PageEditor),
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

	var leftPages []string
	for pageID := range c.pages {
		if set := h.byPage[pageID]; set != nil {
			delete(set, c)
			stillOpenForUser := false
			for other := range set {
				if other.UserID == c.UserID {
					stillOpenForUser = true
					break
				}
			}
			if len(set) == 0 {
				delete(h.byPage, pageID)
			}
			if !stillOpenForUser {
				if editors := h.pages[pageID]; editors != nil {
					delete(editors, c.UserID)
					if len(editors) == 0 {
						delete(h.pages, pageID)
					}
					leftPages = append(leftPages, pageID)
				}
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
	for _, pageID := range leftPages {
		h.BroadcastPagePresence(pageID)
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

// JoinPage subscribes a client to real-time presence for pageID and broadcasts the updated editor list.
func (h *Hub) JoinPage(c *Client, pageID string, ed PageEditor) {
	if pageID == "" || ed.UserID == "" {
		return
	}
	ed.UpdatedAt = time.Now().UnixMilli()
	h.mu.Lock()
	c.ensureInit()
	c.pages[pageID] = true
	if h.byPage[pageID] == nil {
		h.byPage[pageID] = make(map[*Client]bool)
	}
	h.byPage[pageID][c] = true
	if h.pages[pageID] == nil {
		h.pages[pageID] = make(map[string]PageEditor)
	}
	h.pages[pageID][ed.UserID] = ed
	h.mu.Unlock()
	h.BroadcastPagePresence(pageID)
}

// UpdatePageState updates a collaborator's editing flag / active section for pageID and broadcasts it.
func (h *Hub) UpdatePageState(c *Client, pageID string, ed PageEditor) {
	if pageID == "" || ed.UserID == "" {
		return
	}
	ed.UpdatedAt = time.Now().UnixMilli()
	h.mu.Lock()
	c.ensureInit()
	if !c.pages[pageID] {
		c.pages[pageID] = true
		if h.byPage[pageID] == nil {
			h.byPage[pageID] = make(map[*Client]bool)
		}
		h.byPage[pageID][c] = true
	}
	if h.pages[pageID] == nil {
		h.pages[pageID] = make(map[string]PageEditor)
	}
	h.pages[pageID][ed.UserID] = ed
	h.mu.Unlock()
	h.BroadcastPagePresence(pageID)
}

// LeavePage unsubscribes a client from pageID and removes the user if no other tab remains open on that page.
func (h *Hub) LeavePage(c *Client, pageID string) {
	if pageID == "" {
		return
	}
	h.mu.Lock()
	delete(c.pages, pageID)
	shouldBroadcast := false
	if set := h.byPage[pageID]; set != nil {
		delete(set, c)
		stillOpenForUser := false
		for other := range set {
			if other.UserID == c.UserID {
				stillOpenForUser = true
				break
			}
		}
		if len(set) == 0 {
			delete(h.byPage, pageID)
		}
		if !stillOpenForUser {
			if editors := h.pages[pageID]; editors != nil {
				delete(editors, c.UserID)
				if len(editors) == 0 {
					delete(h.pages, pageID)
				}
				shouldBroadcast = true
			}
		}
	}
	h.mu.Unlock()
	if shouldBroadcast {
		h.BroadcastPagePresence(pageID)
	}
}

// PageEditors returns a sorted snapshot of live viewers/editors currently inside pageID.
func (h *Hub) PageEditors(pageID string) []PageEditor {
	h.mu.RLock()
	defer h.mu.RUnlock()
	editors := h.pages[pageID]
	out := make([]PageEditor, 0, len(editors))
	for _, ed := range editors {
		out = append(out, ed)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Editing != out[j].Editing {
			return out[i].Editing
		}
		return out[i].DisplayName < out[j].DisplayName
	})
	return out
}

// BroadcastPagePresence sends the live editor list to every client viewing pageID.
func (h *Hub) BroadcastPagePresence(pageID string) {
	editors := h.PageEditors(pageID)
	data, err := json.Marshal(Envelope{
		Type: "page.presence",
		Payload: map[string]any{
			"page_id": pageID,
			"editors": editors,
		},
	})
	if err != nil {
		return
	}
	h.mu.RLock()
	targets := h.byPage[pageID]
	for c := range targets {
		c.sendNonBlocking(data)
	}
	h.mu.RUnlock()
}

// BroadcastPageUpdated notifies all clients currently viewing pageID that a newer version was saved.
func (h *Hub) BroadcastPageUpdated(pageID string, payload any) {
	data, err := json.Marshal(Envelope{
		Type:    "page.updated",
		Payload: payload,
	})
	if err != nil {
		return
	}
	h.mu.RLock()
	targets := h.byPage[pageID]
	for c := range targets {
		c.sendNonBlocking(data)
	}
	h.mu.RUnlock()
}
