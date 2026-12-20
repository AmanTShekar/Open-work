package handlers

import (
	"encoding/json"
	"testing"
	"time"
)

func TestChannelDTOReadReceiptsJSON(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	authorID := "11111111-1111-1111-1111-111111111111"
	ch := ChannelDTO{
		ID:                  "22222222-2222-2222-2222-222222222222",
		Kind:                "dm",
		Visibility:          "private",
		Name:                "Direct Message",
		LastMessageBody:     "Hello there",
		LastMessageAuthor:   "Aman Shekar",
		LastMessageAuthorID: &authorID,
		LastMessageAt:       &now,
		UnreadCount:         0,
		ReadReceipts: []ChannelReadReceiptDTO{
			{
				UserID:     "33333333-3333-3333-3333-333333333333",
				LastReadAt: now,
			},
		},
	}

	raw, err := json.Marshal(ch)
	if err != nil {
		t.Fatalf("marshal ChannelDTO: %v", err)
	}

	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unmarshal ChannelDTO: %v", err)
	}
	if decoded["last_message_author_id"] != authorID {
		t.Fatalf("expected last_message_author_id=%s, got %v", authorID, decoded["last_message_author_id"])
	}
	receipts, ok := decoded["read_receipts"].([]any)
	if !ok || len(receipts) != 1 {
		t.Fatalf("expected 1 read receipt, got %v", decoded["read_receipts"])
	}
}
