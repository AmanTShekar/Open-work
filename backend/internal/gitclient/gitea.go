package gitclient

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Client talks to Gitea's REST API v1 to manage repos, collaborators, worktrees, diffs, PRs, and webhooks.
type Client struct {
	baseURL    string
	adminToken string
	httpClient *http.Client
}

// BranchInfo represents a Git branch from Gitea.
type BranchInfo struct {
	Name   string `json:"name"`
	Commit struct {
		ID string `json:"id"`
	} `json:"commit"`
	Protected bool `json:"protected"`
}

// TreeEntry represents a file or directory in a repository worktree.
type TreeEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Type string `json:"type"` // "file" or "dir"
	Size int64  `json:"size"`
	SHA  string `json:"sha"`
}

// FileContent represents decoded file contents + SHA for in-browser editing.
type FileContent struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	SHA     string `json:"sha"`
	Content string `json:"content"`
	Size    int64  `json:"size"`
}

// CommitInfo describes a commit in branch history.
type CommitInfo struct {
	SHA     string `json:"sha"`
	HTMLURL string `json:"html_url"`
	Commit  struct {
		Message string `json:"message"`
		Author  struct {
			Name  string    `json:"name"`
			Email string    `json:"email"`
			Date  time.Time `json:"date"`
		} `json:"author"`
	} `json:"commit"`
}

// PullRequestInfo represents a Gitea Pull Request.
type PullRequestInfo struct {
	Number    int       `json:"number"`
	Title     string    `json:"title"`
	Body      string    `json:"body"`
	State     string    `json:"state"`
	Merged    bool      `json:"merged"`
	Mergeable bool      `json:"mergeable"`
	CreatedAt time.Time `json:"created_at"`
	User      struct {
		Login string `json:"login"`
	} `json:"user"`
	Head struct {
		Ref string `json:"ref"`
		SHA string `json:"sha"`
	} `json:"head"`
	Base struct {
		Ref string `json:"ref"`
	} `json:"base"`
}

// New constructs a Gitea REST client.
func New(baseURL, adminToken string) *Client {
	return &Client{
		baseURL:    strings.TrimRight(baseURL, "/"),
		adminToken: strings.TrimSpace(adminToken),
		httpClient: &http.Client{Timeout: 12 * time.Second},
	}
}

// Configured reports whether a Gitea admin token is available.
func (c *Client) Configured() bool {
	return c != nil && c.baseURL != "" && c.adminToken != ""
}

func (c *Client) do(ctx context.Context, method, path string, body any, out any) (int, error) {
	if !c.Configured() {
		return 0, fmt.Errorf("GITEA_ADMIN_TOKEN is not configured")
	}
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return 0, err
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+"/api/v1"+path, reader)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "token "+c.adminToken)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode >= 400 {
		return resp.StatusCode, fmt.Errorf("gitea API %s %s returned %d: %s", method, path, resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	if out != nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, out); err != nil {
			return resp.StatusCode, err
		}
	}
	return resp.StatusCode, nil
}

// EnsureOrg ensures the Work Group organization exists in Gitea.
func (c *Client) EnsureOrg(ctx context.Context, orgName string) error {
	status, err := c.do(ctx, http.MethodGet, "/orgs/"+url.PathEscape(orgName), nil, nil)
	if err == nil && status == 200 {
		return nil
	}
	_, err = c.do(ctx, http.MethodPost, "/orgs", map[string]any{
		"username":   orgName,
		"visibility": "private",
	}, nil)
	return err
}

// EnsureUser creates or looks up a Gitea user account for automatic scoped repo access.
func (c *Client) EnsureUser(ctx context.Context, username, email, displayName, randomPassword string) (int64, error) {
	var existing struct {
		ID int64 `json:"id"`
	}
	if status, err := c.do(ctx, http.MethodGet, "/users/"+url.PathEscape(username), nil, &existing); err == nil && status == 200 {
		return existing.ID, nil
	}
	var created struct {
		ID int64 `json:"id"`
	}
	_, err := c.do(ctx, http.MethodPost, "/admin/users", map[string]any{
		"username":             username,
		"email":                email,
		"full_name":            displayName,
		"password":             randomPassword,
		"must_change_password": false,
		"visibility":           "private",
	}, &created)
	return created.ID, err
}

// AddSSHKey attaches a user's public SSH key inside Gitea.
func (c *Client) AddSSHKey(ctx context.Context, username, title, key string) error {
	_, err := c.do(ctx, http.MethodPost, "/admin/users/"+url.PathEscape(username)+"/keys", map[string]any{
		"title":     title,
		"key":       strings.TrimSpace(key),
		"read_only": false,
	}, nil)
	return err
}

// CreateRepo initializes a new Git repository inside the Work Group org with an initial branch commit.
func (c *Client) CreateRepo(ctx context.Context, orgName, repoName, description, defaultBranch string, private bool) error {
	if err := c.EnsureOrg(ctx, orgName); err != nil {
		return err
	}
	_, err := c.do(ctx, http.MethodPost, "/orgs/"+url.PathEscape(orgName)+"/repos", map[string]any{
		"name":           repoName,
		"description":    description,
		"private":        private,
		"auto_init":      true,
		"default_branch": defaultBranch,
	}, nil)
	return err
}

// SyncCollaborator sets or updates a user's permission ("read", "write", "admin") on a Gitea repo.
func (c *Client) SyncCollaborator(ctx context.Context, orgName, repoName, username, permission string) error {
	giteaPerm := "read"
	switch permission {
	case "write":
		giteaPerm = "write"
	case "maintain", "admin":
		giteaPerm = "admin"
	}
	path := fmt.Sprintf("/repos/%s/%s/collaborators/%s", url.PathEscape(orgName), url.PathEscape(repoName), url.PathEscape(username))
	_, err := c.do(ctx, http.MethodPut, path, map[string]any{"permission": giteaPerm}, nil)
	return err
}

// RemoveCollaborator revokes a user's access to a Gitea repo immediately.
func (c *Client) RemoveCollaborator(ctx context.Context, orgName, repoName, username string) error {
	path := fmt.Sprintf("/repos/%s/%s/collaborators/%s", url.PathEscape(orgName), url.PathEscape(repoName), url.PathEscape(username))
	_, err := c.do(ctx, http.MethodDelete, path, nil, nil)
	return err
}

// EnsureWebhook creates a signed Gitea push/PR webhook pointing back to Nexus.
func (c *Client) EnsureWebhook(ctx context.Context, orgName, repoName, targetURL, secret string) error {
	path := fmt.Sprintf("/repos/%s/%s/hooks", url.PathEscape(orgName), url.PathEscape(repoName))
	_, err := c.do(ctx, http.MethodPost, path, map[string]any{
		"type":   "gitea",
		"active": true,
		"events": []string{"push", "pull_request", "create", "delete"},
		"config": map[string]string{
			"url":          targetURL,
			"content_type": "json",
			"secret":       secret,
		},
	}, nil)
	return err
}

// ListBranches returns branches for a repository.
func (c *Client) ListBranches(ctx context.Context, orgName, repoName string) ([]BranchInfo, error) {
	var out []BranchInfo
	path := fmt.Sprintf("/repos/%s/%s/branches", url.PathEscape(orgName), url.PathEscape(repoName))
	_, err := c.do(ctx, http.MethodGet, path, nil, &out)
	return out, err
}

// escapeRepoPath cleans and escapes each path segment individually while blocking traversal (..).
func escapeRepoPath(p string) (string, error) {
	trimmed := strings.Trim(strings.TrimSpace(p), "/")
	if trimmed == "" {
		return "", nil
	}
	parts := strings.Split(trimmed, "/")
	out := make([]string, 0, len(parts))
	for _, seg := range parts {
		if seg == "" || seg == "." {
			continue
		}
		if seg == ".." {
			return "", fmt.Errorf("invalid repository path: traversal not allowed")
		}
		out = append(out, url.PathEscape(seg))
	}
	return strings.Join(out, "/"), nil
}

// ListContents lists files/directories at dirPath for a branch or commit ref.
func (c *Client) ListContents(ctx context.Context, orgName, repoName, ref, dirPath string) ([]TreeEntry, error) {
	clean, err := escapeRepoPath(dirPath)
	if err != nil {
		return nil, err
	}
	path := fmt.Sprintf("/repos/%s/%s/contents/%s?ref=%s", url.PathEscape(orgName), url.PathEscape(repoName), clean, url.QueryEscape(ref))
	var out []TreeEntry
	_, err = c.do(ctx, http.MethodGet, path, nil, &out)
	return out, err
}

// GetFile fetches and decodes a file from Gitea for viewing or in-browser editing.
func (c *Client) GetFile(ctx context.Context, orgName, repoName, ref, filePath string) (*FileContent, error) {
	clean, err := escapeRepoPath(filePath)
	if err != nil {
		return nil, err
	}
	path := fmt.Sprintf("/repos/%s/%s/contents/%s?ref=%s", url.PathEscape(orgName), url.PathEscape(repoName), clean, url.QueryEscape(ref))
	var raw struct {
		Name    string `json:"name"`
		Path    string `json:"path"`
		SHA     string `json:"sha"`
		Content string `json:"content"`
		Size    int64  `json:"size"`
	}
	if _, err := c.do(ctx, http.MethodGet, path, nil, &raw); err != nil {
		return nil, err
	}
	decoded, err := base64.StdEncoding.DecodeString(strings.ReplaceAll(raw.Content, "\n", ""))
	if err != nil {
		decoded = []byte(raw.Content)
	}
	return &FileContent{
		Name:    raw.Name,
		Path:    raw.Path,
		SHA:     raw.SHA,
		Content: string(decoded),
		Size:    raw.Size,
	}, nil
}

// CommitFile creates or updates a file directly from the in-browser code editor.
func (c *Client) CommitFile(ctx context.Context, orgName, repoName, branch, filePath, content, message, sha, authorName, authorEmail string) error {
	clean, err := escapeRepoPath(filePath)
	if err != nil || clean == "" {
		return fmt.Errorf("invalid file path")
	}
	path := fmt.Sprintf("/repos/%s/%s/contents/%s", url.PathEscape(orgName), url.PathEscape(repoName), clean)
	method := http.MethodPost
	payload := map[string]any{
		"branch":  branch,
		"content": base64.StdEncoding.EncodeToString([]byte(content)),
		"message": message,
		"author": map[string]string{
			"name":  authorName,
			"email": authorEmail,
		},
	}
	if sha != "" {
		method = http.MethodPut
		payload["sha"] = sha
	}
	_, err = c.do(ctx, method, path, payload, nil)
	return err
}

// ListCommits fetches commit history for a branch.
func (c *Client) ListCommits(ctx context.Context, orgName, repoName, branch string) ([]CommitInfo, error) {
	path := fmt.Sprintf("/repos/%s/%s/commits?sha=%s&limit=30", url.PathEscape(orgName), url.PathEscape(repoName), url.QueryEscape(branch))
	var out []CommitInfo
	_, err := c.do(ctx, http.MethodGet, path, nil, &out)
	return out, err
}

// GetCommitDiff fetches unified raw diff text for a commit SHA.
func (c *Client) GetCommitDiff(ctx context.Context, orgName, repoName, sha string) (string, error) {
	if !c.Configured() {
		return "", fmt.Errorf("GITEA_ADMIN_TOKEN is not configured")
	}
	path := fmt.Sprintf("%s/api/v1/repos/%s/%s/git/commits/%s.diff", c.baseURL, url.PathEscape(orgName), url.PathEscape(repoName), url.PathEscape(sha))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "token "+c.adminToken)
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("diff fetch failed (%d)", resp.StatusCode)
	}
	return string(b), nil
}

// ListPullRequests lists open or closed PRs for a repository.
func (c *Client) ListPullRequests(ctx context.Context, orgName, repoName, state string) ([]PullRequestInfo, error) {
	if state == "" {
		state = "open"
	}
	path := fmt.Sprintf("/repos/%s/%s/pulls?state=%s", url.PathEscape(orgName), url.PathEscape(repoName), url.QueryEscape(state))
	var out []PullRequestInfo
	_, err := c.do(ctx, http.MethodGet, path, nil, &out)
	return out, err
}

// CreatePullRequest opens a Pull Request between headBranch and baseBranch.
func (c *Client) CreatePullRequest(ctx context.Context, orgName, repoName, title, body, headBranch, baseBranch string) (*PullRequestInfo, error) {
	path := fmt.Sprintf("/repos/%s/%s/pulls", url.PathEscape(orgName), url.PathEscape(repoName))
	var out PullRequestInfo
	_, err := c.do(ctx, http.MethodPost, path, map[string]any{
		"title": title,
		"body":  body,
		"head":  headBranch,
		"base":  baseBranch,
	}, &out)
	return &out, err
}

// MergePullRequest merges an approved Pull Request cleanly.
func (c *Client) MergePullRequest(ctx context.Context, orgName, repoName string, prNumber int, method string) error {
	if method == "" {
		method = "squash"
	}
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d/merge", url.PathEscape(orgName), url.PathEscape(repoName), prNumber)
	_, err := c.do(ctx, http.MethodPost, path, map[string]any{"Do": method}, nil)
	return err
}
