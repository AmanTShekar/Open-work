package handlers

import (
	"sort"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/nexus-collab/backend/internal/rbac"
	"github.com/nexus-collab/backend/internal/security"
)

// SearchResult represents a single global search hit across People (#tag), Work Groups, Docs, Tasks, Assets, Channels, Messages, or Repos.
type SearchResult struct {
	Kind        string  `json:"kind"` // "user", "work_group", "page", "task", "asset", "channel", "message", "git_repo"
	ID          string  `json:"id"`
	WorkGroupID string  `json:"work_group_id"`
	ChannelID   string  `json:"channel_id,omitempty"`
	ChannelKind string  `json:"channel_kind,omitempty"`
	Title       string  `json:"title"`
	Subtitle    string  `json:"subtitle"`
	Snippet     string  `json:"snippet,omitempty"`
	Score       float64 `json:"score,omitempty"`
}

// effectiveGroupPermSQL evaluates exact Discord-style group permissions matching rbac.ResolveGroupAccess:
// - $2 (isOwner): PermAdministrator ($4)
// - gm.user_id IS NOT NULL: member's assigned role permissions (even on open groups)
// - wg.visibility = 'open': OpenGroupBaseline ($5)
const effectiveGroupPermSQL = `(CASE WHEN $2 = TRUE THEN $4::bigint WHEN gm.user_id IS NOT NULL THEN COALESCE(r.permissions, 0) WHEN wg.visibility = 'open' THEN $5::bigint ELSE 0::bigint END)`

func normalizeSearchKind(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "user", "users", "dm", "person", "people":
		return "user"
	case "work_group", "group", "groups":
		return "work_group"
	case "page", "pages", "doc", "docs", "sheet":
		return "page"
	case "task", "tasks", "issue", "issues":
		return "task"
	case "asset", "assets", "file", "files", "media":
		return "asset"
	case "channel", "channels":
		return "channel"
	case "message", "messages", "msg", "chat":
		return "message"
	case "git_repo", "git", "repo", "repos":
		return "git_repo"
	default:
		return ""
	}
}

// parseSearchQueryAndKind parses optional explicit ?kind= or prefix shorthand like "msg:budget".
func parseSearchQueryAndKind(rawQ, rawKind string) (cleanQ string, kindFilter string) {
	q := strings.TrimSpace(rawQ)
	kindFilter = normalizeSearchKind(rawKind)

	if kindFilter == "" && q != "" {
		if idx := strings.IndexByte(q, ':'); idx > 0 && idx <= 10 {
			prefix := q[:idx]
			if parsed := normalizeSearchKind(prefix); parsed != "" {
				kindFilter = parsed
				q = strings.TrimSpace(q[idx+1:])
			}
		}
	}
	return q, kindFilter
}

func cleanSearchSnippet(raw string, maxRunes int) string {
	cleaned := strings.Join(strings.Fields(strings.TrimSpace(raw)), " ")
	if cleaned == "" || maxRunes <= 0 {
		return ""
	}
	runes := []rune(cleaned)
	if len(runes) <= maxRunes {
		return cleaned
	}
	return strings.TrimSpace(string(runes[:maxRunes])) + "..."
}

func wantSearchKind(kindFilter, target string) bool {
	return kindFilter == "" || kindFilter == target
}

// GlobalSearch searches across all accessible Work Groups, Docs & Page Bodies, Tasks & Comments,
// Messages & DMs, Media & Annotations, Channels, People, and Repos for Ctrl+K.
func (e *Env) GlobalSearch(c *fiber.Ctx) error {
	uid, isOwner := security.CurrentUser(c)
	q, kindFilter := parseSearchQueryAndKind(c.Query("q"), c.Query("kind"))
	if q == "" {
		return c.JSON(fiber.Map{"results": []SearchResult{}, "kind": kindFilter})
	}
	pattern := "%" + q + "%"
	adminBit := rbac.PermAdministrator
	baseline := rbac.OpenGroupBaseline

	results := []SearchResult{}

	// 0. People by Name, @username, or Discord-style Special ID (#TAG / username#TAG)
	if wantSearchKind(kindFilter, "user") {
		cleanUserQ := strings.TrimPrefix(strings.TrimPrefix(q, "@"), "#")
		userPattern := "%" + cleanUserQ + "%"
		if rows, err := e.Pool.Query(c.Context(), `
			SELECT id, display_name, username, user_tag, pronouns, custom_status
			FROM users
			WHERE is_active = TRUE
			  AND id <> $1
			  AND (
				display_name ILIKE $2
				OR username ILIKE $2
				OR user_tag ILIKE $2
				OR ('#' || user_tag) ILIKE $2
				OR (username || '#' || user_tag) ILIKE $2
			  )
			ORDER BY CASE WHEN UPPER(user_tag) = UPPER($3) THEN 0 ELSE 1 END, display_name ASC
			LIMIT 8
		`, uid, userPattern, cleanUserQ); err == nil {
			for rows.Next() {
				var id, dname, uname, utag, pronouns, cstatus string
				if rows.Scan(&id, &dname, &uname, &utag, &pronouns, &cstatus) == nil {
					sub := "DM teammate"
					if pronouns != "" {
						sub = pronouns + " · DM teammate"
					} else if cstatus != "" {
						sub = cstatus + " · DM teammate"
					}
					results = append(results, SearchResult{
						Kind:     "user",
						ID:       id,
						Title:    dname + " (@" + uname + "#" + utag + ")",
						Subtitle: sub,
						Score:    0.9,
					})
				}
			}
			rows.Close()
		}
	}

	// 1. Work Groups (requires PermViewGroup)
	if wantSearchKind(kindFilter, "work_group") {
		if rows, err := e.Pool.Query(c.Context(), `
			SELECT wg.id, wg.name, wg.visibility, wg.description
			FROM work_groups wg
			LEFT JOIN group_memberships gm ON gm.work_group_id = wg.id AND gm.user_id = $1
			LEFT JOIN roles r ON r.id = gm.role_id
			WHERE wg.archived_at IS NULL
			  AND ((`+effectiveGroupPermSQL+` & ($4::bigint | $6::bigint)) <> 0)
			  AND (wg.name ILIKE $3 OR wg.description ILIKE $3)
			LIMIT 8
		`, uid, isOwner, pattern, adminBit, baseline, rbac.PermViewGroup); err == nil {
			for rows.Next() {
				var id, name, vis, desc string
				if rows.Scan(&id, &name, &vis, &desc) == nil {
					results = append(results, SearchResult{
						Kind:        "work_group",
						ID:          id,
						WorkGroupID: id,
						Title:       name,
						Subtitle:    vis + " work group",
						Snippet:     cleanSearchSnippet(desc, 140),
						Score:       0.75,
					})
				}
			}
			rows.Close()
		}
	}

	// 2. Pages & Spreadsheets (Full-Text Search over Title + Page/Cell Content)
	if wantSearchKind(kindFilter, "page") {
		if rows, err := e.Pool.Query(c.Context(), `
			WITH tsq AS (SELECT websearch_to_tsquery('english', $7) AS q)
			SELECT
				p.id,
				p.work_group_id,
				p.title,
				p.doc_type,
				wg.name,
				ts_headline(
					'english',
					coalesce(ow_extract_page_text(p.content_json), ''),
					tsq.q,
					'MaxWords=18, MinWords=6, ShortWord=3, StartSel=[[, StopSel=]]'
				) AS snippet,
				ts_rank_cd(
					setweight(to_tsvector('english', coalesce(p.title, '')), 'A') ||
					setweight(to_tsvector('english', coalesce(ow_extract_page_text(p.content_json), '')), 'B'),
					tsq.q
				) + CASE WHEN p.title ILIKE $3 THEN 0.5 ELSE 0 END AS rank
			FROM pages p
			CROSS JOIN tsq
			JOIN work_groups wg ON wg.id = p.work_group_id
			LEFT JOIN group_memberships gm ON gm.work_group_id = wg.id AND gm.user_id = $1
			LEFT JOIN roles r ON r.id = gm.role_id
			WHERE wg.archived_at IS NULL AND p.deleted_at IS NULL
			  AND ((`+effectiveGroupPermSQL+` & ($4::bigint | $6::bigint)) <> 0)
			  AND (
				p.created_by = $1
				OR (
					(p.access_scope <> 'author_only' OR $2 = TRUE)
					AND (
						$2 = TRUE
						OR (`+effectiveGroupPermSQL+` & $4::bigint) <> 0
						OR (
							(p.min_role_position <= 0 OR COALESCE(r.position, 0) >= p.min_role_position)
							AND (jsonb_array_length(p.allowed_role_ids) = 0 OR (r.id IS NOT NULL AND p.allowed_role_ids ? r.id::text))
						)
					)
				)
			  )
			  AND (
				(setweight(to_tsvector('english', coalesce(p.title, '')), 'A') ||
				 setweight(to_tsvector('english', coalesce(ow_extract_page_text(p.content_json), '')), 'B')) @@ tsq.q
				OR p.title ILIKE $3
				OR ow_extract_page_text(p.content_json) ILIKE $3
			  )
			ORDER BY rank DESC, p.updated_at DESC
			LIMIT 12
		`, uid, isOwner, pattern, adminBit, baseline, rbac.PermViewDocs, q); err == nil {
			for rows.Next() {
				var id, wgID, title, docType, wgName, snippet string
				var rank float64
				if rows.Scan(&id, &wgID, &title, &docType, &wgName, &snippet, &rank) == nil {
					label := "Doc"
					if docType == "sheet" {
						label = "Sheet"
					}
					results = append(results, SearchResult{
						Kind:        "page",
						ID:          id,
						WorkGroupID: wgID,
						Title:       title,
						Subtitle:    label + " in " + wgName,
						Snippet:     cleanSearchSnippet(snippet, 160),
						Score:       rank + 0.6,
					})
				}
			}
			rows.Close()
		}
	}

	// 3. Tasks & Issues (Full-Text over Code, Title, Description, Labels & Issue Comments)
	if wantSearchKind(kindFilter, "task") {
		if rows, err := e.Pool.Query(c.Context(), `
			WITH tsq AS (SELECT websearch_to_tsquery('english', $7) AS q)
			SELECT
				t.id,
				t.work_group_id,
				t.code,
				t.title,
				t.status,
				wg.name,
				coalesce((
					SELECT ts_headline('english', tc.body, tsq.q, 'MaxWords=16, MinWords=5, StartSel=[[, StopSel=]]')
					FROM task_comments tc
					WHERE tc.task_id = t.id AND tc.deleted_at IS NULL
					  AND (to_tsvector('english', tc.body) @@ tsq.q OR tc.body ILIKE $3)
					ORDER BY tc.created_at DESC
					LIMIT 1
				), ts_headline('english', coalesce(t.description, ''), tsq.q, 'MaxWords=16, MinWords=5, StartSel=[[, StopSel=]]')) AS snippet,
				ts_rank_cd(
					setweight(to_tsvector('english', coalesce(t.code, '') || ' ' || coalesce(t.external_jira_key, '') || ' ' || coalesce(t.title, '')), 'A') ||
					setweight(to_tsvector('english', coalesce(t.description, '') || ' ' || coalesce(ow_extract_task_tags(t.tags), '')), 'B'),
					tsq.q
				) + CASE WHEN t.code ILIKE $3 OR t.external_jira_key ILIKE $3 THEN 0.8 WHEN t.title ILIKE $3 THEN 0.5 ELSE 0 END AS rank
			FROM tasks t
			CROSS JOIN tsq
			JOIN work_groups wg ON wg.id = t.work_group_id
			LEFT JOIN group_memberships gm ON gm.work_group_id = wg.id AND gm.user_id = $1
			LEFT JOIN roles r ON r.id = gm.role_id
			WHERE wg.archived_at IS NULL AND t.deleted_at IS NULL
			  AND ((`+effectiveGroupPermSQL+` & ($4::bigint | $6::bigint | $8::bigint)) <> 0)
			  AND (
				((`+effectiveGroupPermSQL+` & ($4::bigint | $8::bigint)) <> 0)
				OR (
					t.issue_type IN ('task', 'subtask')
					AND t.sprint_id IS NULL
					AND COALESCE(t.external_jira_key, '') = ''
					AND t.story_points IS NULL
				)
			  )
			  AND (
				(setweight(to_tsvector('english', coalesce(t.code, '') || ' ' || coalesce(t.external_jira_key, '') || ' ' || coalesce(t.title, '')), 'A') ||
				 setweight(to_tsvector('english', coalesce(t.description, '') || ' ' || coalesce(ow_extract_task_tags(t.tags), '')), 'B')) @@ tsq.q
				OR t.title ILIKE $3
				OR t.code ILIKE $3
				OR t.external_jira_key ILIKE $3
				OR t.description ILIKE $3
				OR ow_extract_task_tags(t.tags) ILIKE $3
				OR EXISTS (
					SELECT 1 FROM task_comments tc
					WHERE tc.task_id = t.id AND tc.deleted_at IS NULL
					  AND (to_tsvector('english', tc.body) @@ tsq.q OR tc.body ILIKE $3)
				)
			  )
			ORDER BY rank DESC, t.updated_at DESC
			LIMIT 12
		`, uid, isOwner, pattern, adminBit, baseline, rbac.PermViewTasks, q, rbac.PermViewJira); err == nil {
			for rows.Next() {
				var id, wgID, code, title, status, wgName, snippet string
				var rank float64
				if rows.Scan(&id, &wgID, &code, &title, &status, &wgName, &snippet, &rank) == nil {
					results = append(results, SearchResult{
						Kind:        "task",
						ID:          id,
						WorkGroupID: wgID,
						Title:       "[" + code + "] " + title,
						Subtitle:    strings.ReplaceAll(status, "_", " ") + " · " + wgName,
						Snippet:     cleanSearchSnippet(snippet, 160),
						Score:       rank + 0.65,
					})
				}
			}
			rows.Close()
		}
	}

	// 4. Messages & Direct Messages (Full-Text Search inside Channel & DM conversations)
	if wantSearchKind(kindFilter, "message") {
		if rows, err := e.Pool.Query(c.Context(), `
			WITH tsq AS (SELECT websearch_to_tsquery('english', $7) AS q)
			SELECT
				m.id,
				coalesce(ch.work_group_id::text, ''),
				ch.id,
				ch.kind,
				ch.name,
				coalesce(wg.name, 'Direct Message'),
				coalesce(u.display_name, 'System'),
				m.created_at,
				ts_headline('english', m.body, tsq.q, 'MaxWords=18, MinWords=5, ShortWord=3, StartSel=[[, StopSel=]]') AS snippet,
				ts_rank_cd(to_tsvector('english', coalesce(m.body, '')), tsq.q) + CASE WHEN m.body ILIKE $3 THEN 0.25 ELSE 0 END AS rank
			FROM messages m
			CROSS JOIN tsq
			JOIN channels ch ON ch.id = m.channel_id
			LEFT JOIN work_groups wg ON wg.id = ch.work_group_id
			LEFT JOIN users u ON u.id = m.author_id
			LEFT JOIN group_memberships gm ON gm.work_group_id = wg.id AND gm.user_id = $1
			LEFT JOIN roles r ON r.id = gm.role_id
			LEFT JOIN channel_members cm ON cm.channel_id = ch.id AND cm.user_id = $1
			WHERE m.deleted_at IS NULL
			  AND (
				(ch.kind = 'dm' AND cm.user_id IS NOT NULL)
				OR (
					ch.kind <> 'dm'
					AND wg.archived_at IS NULL
					AND ((`+effectiveGroupPermSQL+` & ($4::bigint | $6::bigint)) <> 0)
					AND ($2 = TRUE OR ch.visibility = 'open' OR cm.user_id IS NOT NULL)
				)
			  )
			  AND (to_tsvector('english', coalesce(m.body, '')) @@ tsq.q OR m.body ILIKE $3)
			ORDER BY rank DESC, m.created_at DESC
			LIMIT 12
		`, uid, isOwner, pattern, adminBit, baseline, rbac.PermViewGroup, q); err == nil {
			for rows.Next() {
				var id, wgID, chID, chKind, chName, wgName, authorName, snippet string
				var createdAt time.Time
				var rank float64
				if rows.Scan(&id, &wgID, &chID, &chKind, &chName, &wgName, &authorName, &createdAt, &snippet, &rank) == nil {
					location := "#" + chName
					if chKind == "dm" {
						location = "Direct Message"
						if chName != "" && chName != "Direct Message" {
							location = chName
						}
					}
					results = append(results, SearchResult{
						Kind:        "message",
						ID:          id,
						WorkGroupID: wgID,
						ChannelID:   chID,
						ChannelKind: chKind,
						Title:       authorName + " in " + location,
						Subtitle:    createdAt.Local().Format("Jan 2 15:04") + " · " + wgName,
						Snippet:     cleanSearchSnippet(snippet, 160),
						Score:       rank + 0.55,
					})
				}
			}
			rows.Close()
		}
	}

	// 5. Creative Assets & Pin Annotations (requires PermViewAssets + channel/role_level upload access compliance)
	if wantSearchKind(kindFilter, "asset") {
		if rows, err := e.Pool.Query(c.Context(), `
			SELECT
				a.id,
				a.work_group_id,
				a.file_name,
				a.approval_status,
				a.mime_type,
				wg.name,
				coalesce((
					SELECT ma.body
					FROM media_annotations ma
					WHERE ma.asset_id = a.id AND ma.body ILIKE $3
					ORDER BY ma.created_at DESC
					LIMIT 1
				), '') AS note_match
			FROM assets a
			JOIN work_groups wg ON wg.id = a.work_group_id
			LEFT JOIN group_memberships gm ON gm.work_group_id = wg.id AND gm.user_id = $1
			LEFT JOIN roles r ON r.id = gm.role_id
			LEFT JOIN channels ch ON ch.id = a.channel_id
			LEFT JOIN channel_members cm ON cm.channel_id = ch.id AND cm.user_id = $1
			WHERE wg.archived_at IS NULL AND a.deleted_at IS NULL
			  AND ((`+effectiveGroupPermSQL+` & ($4::bigint | $6::bigint)) <> 0)
			  AND (
				a.created_by = $1
				OR (
					(
						a.access_scope <> 'channel'
						OR a.channel_id IS NULL
						OR (ch.kind <> 'dm' AND ch.visibility = 'open')
						OR cm.user_id IS NOT NULL
						OR ($2 = TRUE AND COALESCE(ch.kind, '') <> 'dm')
					)
					AND (
						$2 = TRUE
						OR (`+effectiveGroupPermSQL+` & $4::bigint) <> 0
						OR (
							(a.min_role_position <= 0 OR COALESCE(r.position, 0) >= a.min_role_position)
							AND (jsonb_array_length(a.allowed_role_ids) = 0 OR (r.id IS NOT NULL AND a.allowed_role_ids ? r.id::text))
						)
					)
				)
			  )
			  AND (
				a.file_name ILIKE $3
				OR a.mime_type ILIKE $3
				OR EXISTS (SELECT 1 FROM media_annotations ma WHERE ma.asset_id = a.id AND ma.body ILIKE $3)
			  )
			LIMIT 8
		`, uid, isOwner, pattern, adminBit, baseline, rbac.PermViewAssets); err == nil {
			for rows.Next() {
				var id, wgID, fname, status, mimeType, wgName, noteMatch string
				if rows.Scan(&id, &wgID, &fname, &status, &mimeType, &wgName, &noteMatch) == nil {
					snippet := mimeType
					if noteMatch != "" {
						snippet = "Review note: " + noteMatch
					}
					results = append(results, SearchResult{
						Kind:        "asset",
						ID:          id,
						WorkGroupID: wgID,
						Title:       fname,
						Subtitle:    "Media (" + status + ") · " + wgName,
						Snippet:     cleanSearchSnippet(snippet, 150),
						Score:       0.6,
					})
				}
			}
			rows.Close()
		}
	}

	// 6. Accessible Channels (requires PermViewGroup + channel open or membership)
	if wantSearchKind(kindFilter, "channel") {
		if rows, err := e.Pool.Query(c.Context(), `
			SELECT ch.id, ch.work_group_id, ch.name, ch.kind, ch.topic, wg.name
			FROM channels ch
			JOIN work_groups wg ON wg.id = ch.work_group_id
			LEFT JOIN group_memberships gm ON gm.work_group_id = wg.id AND gm.user_id = $1
			LEFT JOIN roles r ON r.id = gm.role_id
			LEFT JOIN channel_members cm ON cm.channel_id = ch.id AND cm.user_id = $1
			WHERE wg.archived_at IS NULL AND ch.kind <> 'dm'
			  AND ((`+effectiveGroupPermSQL+` & ($4::bigint | $6::bigint)) <> 0)
			  AND ($2 = TRUE OR ch.visibility = 'open' OR cm.user_id IS NOT NULL)
			  AND (ch.name ILIKE $3 OR ch.topic ILIKE $3)
			LIMIT 8
		`, uid, isOwner, pattern, adminBit, baseline, rbac.PermViewGroup); err == nil {
			for rows.Next() {
				var id, wgID, name, kind, topic, wgName string
				if rows.Scan(&id, &wgID, &name, &kind, &topic, &wgName) == nil {
					results = append(results, SearchResult{
						Kind:        "channel",
						ID:          id,
						WorkGroupID: wgID,
						ChannelID:   id,
						ChannelKind: kind,
						Title:       "#" + name,
						Subtitle:    kind + " channel · " + wgName,
						Snippet:     cleanSearchSnippet(topic, 140),
						Score:       0.65,
					})
				}
			}
			rows.Close()
		}
	}

	// 7. Git Repositories (requires PermGitRead/Write/Maintain/Admin or explicit grant)
	if wantSearchKind(kindFilter, "git_repo") {
		gitPermMask := rbac.PermAdministrator | rbac.PermGitRead | rbac.PermGitWrite | rbac.PermGitMaintain
		if rows, err := e.Pool.Query(c.Context(), `
			SELECT gr.id, gr.work_group_id, gr.name, gr.description, wg.name
			FROM git_repos gr
			JOIN work_groups wg ON wg.id = gr.work_group_id
			LEFT JOIN group_memberships gm ON gm.work_group_id = wg.id AND gm.user_id = $1
			LEFT JOIN roles r ON r.id = gm.role_id
			LEFT JOIN git_repo_access gra ON gra.repo_id = gr.id AND gra.user_id = $1
			WHERE wg.archived_at IS NULL
			  AND ($2 = TRUE OR gra.user_id IS NOT NULL OR ((`+effectiveGroupPermSQL+` & $6::bigint) <> 0))
			  AND (gr.name ILIKE $3 OR gr.description ILIKE $3)
			LIMIT 6
		`, uid, isOwner, pattern, adminBit, baseline, gitPermMask); err == nil {
			for rows.Next() {
				var id, wgID, name, desc, wgName string
				if rows.Scan(&id, &wgID, &name, &desc, &wgName) == nil {
					results = append(results, SearchResult{
						Kind:        "git_repo",
						ID:          id,
						WorkGroupID: wgID,
						Title:       name,
						Subtitle:    "Git repo · " + wgName,
						Snippet:     cleanSearchSnippet(desc, 140),
						Score:       0.65,
					})
				}
			}
			rows.Close()
		}
	}

	sort.SliceStable(results, func(i, j int) bool {
		return results[i].Score > results[j].Score
	})

	return c.JSON(fiber.Map{"results": results, "kind": kindFilter})
}
