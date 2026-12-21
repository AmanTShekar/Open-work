package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestJiraHelpersAndValidation(t *testing.T) {
	for _, it := range []string{"epic", "story", "task", "bug", "subtask"} {
		if !isValidIssueType(it) {
			t.Fatalf("expected valid issue_type %q", it)
		}
	}
	if isValidIssueType("feature_req") {
		t.Fatalf("expected invalid issue_type to fail")
	}

	five := 5
	bad := 150
	if err := validateStoryPoints(&five); err != nil {
		t.Fatalf("expected valid points 5, got %v", err)
	}
	if err := validateStoryPoints(&bad); err == nil {
		t.Fatalf("expected story_points=150 to fail")
	}

	k, u, err := validateExternalJiraFields(" proj-42 ", "https://acme.atlassian.net/browse/PROJ-42")
	if err != nil || k != "PROJ-42" || u == "" {
		t.Fatalf("unexpected external jira validation result: k=%q u=%q err=%v", k, u, err)
	}
	if _, _, err := validateExternalJiraFields("PROJ-1", "javascript:alert(1)"); err == nil {
		t.Fatalf("expected javascript URL to be rejected")
	}
}

func TestParseJiraCSV(t *testing.T) {
	csvInput := "\uFEFFIssue key,Issue Type,Summary,Status,Priority,Custom field (Story Points),Labels,Description\n" +
		"ENG-101,Story,Implement SSO login,In Progress,High,8,\"auth, security\",Support OIDC flow\n" +
		"ENG-102,Bug,Fix logout redirect,Closed,Highest,3,hotfix,Handles expired sessions\n"

	rows, err := parseJiraCSV(csvInput)
	if err != nil {
		t.Fatalf("unexpected parseJiraCSV error: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("expected 2 parsed rows, got %d", len(rows))
	}
	if rows[0].ExternalJiraKey != "ENG-101" || rows[0].IssueType != "story" || rows[0].Status != "in_progress" || rows[0].Priority != "high" {
		t.Fatalf("unexpected row 0: %+v", rows[0])
	}
	if rows[0].StoryPoints == nil || *rows[0].StoryPoints != 8 || len(rows[0].Tags) != 2 {
		t.Fatalf("unexpected points/tags row 0: %+v", rows[0])
	}
	if rows[1].IssueType != "bug" || rows[1].Status != "done" || rows[1].Priority != "urgent" {
		t.Fatalf("unexpected row 1: %+v", rows[1])
	}
}

func TestJiraSyncClientAndADF(t *testing.T) {
	if _, err := validateJiraSiteURL("http://company.atlassian.net"); err == nil {
		t.Fatalf("expected non-https external site URL to be rejected")
	}
	if got, err := validateJiraSiteURL("https://company.atlassian.net/"); err != nil || got != "https://company.atlassian.net" {
		t.Fatalf("unexpected site url: %q err=%v", got, err)
	}

	adfBytes, _ := json.Marshal(plainTextToJiraADF("Line one\nLine two"))
	plain := jiraADFToPlainText(adfBytes)
	if plain == "" {
		t.Fatalf("expected non-empty extracted ADF plain text")
	}

	transitionCalled := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/rest/api/3/myself":
			_, _ = w.Write([]byte(`{"displayName":"Atlassian Tester"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/rest/api/3/project/PROJ":
			_, _ = w.Write([]byte(`{"name":"Project Core"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/rest/api/3/issue":
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"key":"PROJ-501"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/rest/api/3/issue/PROJ-501/transitions":
			_, _ = w.Write([]byte(`{"transitions":[{"id":"31","name":"Done","to":{"name":"Done"}}]}`))
		case r.Method == http.MethodPost && r.URL.Path == "/rest/api/3/issue/PROJ-501/transitions":
			transitionCalled = true
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	env := &Env{}
	acc, proj, err := env.verifyJiraAuth(context.Background(), srv.URL, "user@acme.com", "tok", "PROJ")
	if err != nil || acc != "Atlassian Tester" || proj != "Project Core" {
		t.Fatalf("verifyJiraAuth failed: acc=%q proj=%q err=%v", acc, proj, err)
	}

	conn := &jiraConnectionRow{SiteURL: srv.URL, AccountEmail: "user@acme.com", ProjectKey: "PROJ"}
	k, u, err := env.syncTaskToJira(context.Background(), conn, "tok", &TaskDTO{
		Title:     "Ship Jira sync",
		IssueType: "story",
		Priority:  "high",
		Status:    "done",
	})
	if err != nil || k != "PROJ-501" || u != srv.URL+"/browse/PROJ-501" || !transitionCalled {
		t.Fatalf("syncTaskToJira failed: k=%q u=%q tr=%v err=%v", k, u, transitionCalled, err)
	}
}

func TestTouchesJiraIssueFields(t *testing.T) {
	if touchesJiraIssueFields("task", nil, nil, "", "") {
		t.Fatal("plain task should not be flagged as Jira-specific")
	}
	if touchesJiraIssueFields("subtask", nil, nil, "", "") {
		t.Fatal("plain subtask checklist should not be flagged as Jira-specific")
	}
	spID := "sprint-1"
	pts := 3
	if !touchesJiraIssueFields("story", nil, nil, "", "") ||
		!touchesJiraIssueFields("epic", nil, nil, "", "") ||
		!touchesJiraIssueFields("bug", nil, nil, "", "") ||
		!touchesJiraIssueFields("task", &spID, nil, "", "") ||
		!touchesJiraIssueFields("task", nil, &pts, "", "") ||
		!touchesJiraIssueFields("task", nil, nil, "ENG-12", "") {
		t.Fatal("expected Jira issue types, sprint, points, and external keys to require PermManageJira")
	}
}

