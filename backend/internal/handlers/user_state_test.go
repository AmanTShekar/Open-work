package handlers

import (
	"testing"
	"time"
)

func TestUserStateCacheAndNormalization(t *testing.T) {
	if got := normalizeWorkspaceTab("doc"); got != "doc" {
		t.Fatalf("expected doc, got %s", got)
	}
	if got := normalizeWorkspaceTab("jira"); got != "jira" {
		t.Fatalf("expected jira, got %s", got)
	}
	if got := normalizeWorkspaceTab("DM"); got != "dm" {
		t.Fatalf("expected dm, got %s", got)
	}
	if got := normalizeWorkspaceTab("invalid_tab"); got != "chat" {
		t.Fatalf("expected chat fallback, got %s", got)
	}

	if got := normalizeStartupMode("public_chat"); got != "public_chat" {
		t.Fatalf("expected public_chat, got %s", got)
	}
	if got := normalizeStartupMode("anything"); got != "last_visited" {
		t.Fatalf("expected last_visited default, got %s", got)
	}

	cache := NewUserStateCache(50 * time.Millisecond)
	gid := "11111111-1111-1111-1111-111111111111"
	cache.Set("user-1", UserWorkspaceState{
		LastGroupID: &gid,
		LastTab:     "chat",
		StartupMode: "last_visited",
	})
	got, ok := cache.Get("user-1")
	if !ok || got.LastTab != "chat" || got.LastGroupID == nil || *got.LastGroupID != gid {
		t.Fatalf("unexpected cached state: %+v ok=%v", got, ok)
	}

	time.Sleep(70 * time.Millisecond)
	if _, ok := cache.Get("user-1"); ok {
		t.Fatal("expected cached entry to expire after TTL")
	}
}
