package handlers

import "testing"

func TestParseSearchQueryAndKind(t *testing.T) {
	cases := []struct {
		rawQ     string
		rawKind  string
		wantQ    string
		wantKind string
	}{
		{"budget audit", "", "budget audit", ""},
		{"msg:budget audit", "", "budget audit", "message"},
		{"CHAT: quarterly plan", "", "quarterly plan", "message"},
		{"doc:architecture spec", "", "architecture spec", "page"},
		{"issue:ENG-14", "", "ENG-14", "task"},
		{"file:ocr_plan.md", "", "ocr_plan.md", "asset"},
		{"msg:budget", "task", "msg:budget", "task"},
		{"http://localhost:3000", "", "http://localhost:3000", ""},
	}
	for _, tc := range cases {
		gotQ, gotKind := parseSearchQueryAndKind(tc.rawQ, tc.rawKind)
		if gotQ != tc.wantQ || gotKind != tc.wantKind {
			t.Fatalf("parseSearchQueryAndKind(%q, %q) = (%q, %q), want (%q, %q)", tc.rawQ, tc.rawKind, gotQ, gotKind, tc.wantQ, tc.wantKind)
		}
	}
}

func TestCleanSearchSnippet(t *testing.T) {
	got := cleanSearchSnippet("   hello   world\nfrom   [[openwork]]   search   ", 24)
	want := "hello world from [[openw..."
	if got != want {
		t.Fatalf("cleanSearchSnippet = %q, want %q", got, want)
	}
	if empty := cleanSearchSnippet("   \n\t ", 50); empty != "" {
		t.Fatalf("expected empty string, got %q", empty)
	}
}
