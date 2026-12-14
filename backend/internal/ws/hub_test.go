package ws

import (
	"encoding/json"
	"testing"
)

func TestHubPresenceVoiceAndBroadcast(t *testing.T) {
	h := NewHub()
	c1 := &Client{UserID: "u1", Username: "alex", DisplayName: "Alex", Send: make(chan []byte, 16)}
	c2 := &Client{UserID: "u2", Username: "sara", DisplayName: "Sara", Send: make(chan []byte, 16)}

	h.Register(c1)
	h.Register(c2)
	if len(h.OnlineUserIDs()) != 2 {
		t.Fatalf("expected 2 online users, got %d", len(h.OnlineUserIDs()))
	}

	h.Subscribe(c1, "ch-1")
	h.Subscribe(c2, "ch-1")
	// Drain registration broadcasts
	for len(c1.Send) > 0 {
		<-c1.Send
	}

	h.BroadcastChannel("ch-1", "message.created", map[string]string{"body": "hello"})
	raw := <-c1.Send
	var env Envelope
	if err := json.Unmarshal(raw, &env); err != nil || env.Type != "message.created" || env.ChannelID != "ch-1" {
		t.Fatalf("unexpected envelope: %s", raw)
	}

	h.JoinVoice("voice-1", VoiceParticipant{UserID: "u1", Username: "alex", DisplayName: "Alex"}, nil)
	if len(h.VoiceParticipants("voice-1")) != 1 {
		t.Fatal("expected 1 participant in voice-1")
	}

	// Private voice roster should only broadcast to specified recipients, not unrelated users.
	for len(c2.Send) > 0 {
		<-c2.Send
	}
	h.JoinVoice("dm-voice", VoiceParticipant{UserID: "u1", Username: "alex", DisplayName: "Alex"}, []string{"u1"})
	if len(c2.Send) != 0 {
		t.Fatal("expected private dm-voice roster update not to leak to u2")
	}

	// Unregistering last client for u1 should automatically remove them from voice-1.
	h.Unregister(c1)
	if len(h.VoiceParticipants("voice-1")) != 0 {
		t.Fatal("expected voice-1 roster to clear when u1 disconnected")
	}
	if len(h.OnlineUserIDs()) != 1 {
		t.Fatalf("expected 1 online user remaining, got %d", len(h.OnlineUserIDs()))
	}
}
