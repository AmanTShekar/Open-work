package gitclient

import "testing"

func TestEscapeRepoPath(t *testing.T) {
	got, err := escapeRepoPath("/docs/Sprint #1/my spec.md")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != "docs/Sprint%20%231/my%20spec.md" {
		t.Fatalf("unexpected escaped path: %q", got)
	}

	if _, err := escapeRepoPath("../../etc/passwd"); err == nil {
		t.Fatal("expected path traversal .. to be rejected")
	}
}
