package worker

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexus-collab/backend/internal/ws"
)

// StartReminderLoop runs a lightweight background worker that fires due task reminders
// (with instant WebSocket push) and prunes expired sessions and 30-day trashed records hourly.
func StartReminderLoop(ctx context.Context, pool *pgxpool.Pool, hub *ws.Hub) {
	ticker := time.NewTicker(30 * time.Second)
	pruneTicker := time.NewTicker(1 * time.Hour)
	go func() {
		defer ticker.Stop()
		defer pruneTicker.Stop()
		for {
			if err := processDueReminders(ctx, pool, hub); err != nil && ctx.Err() == nil {
				log.Printf("reminder worker error: %v", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-pruneTicker.C:
				pruneExpiredRecords(ctx, pool)
			case <-ticker.C:
			}
		}
	}()
}

func processDueReminders(ctx context.Context, pool *pgxpool.Pool, hub *ws.Hub) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	type dueReminder struct {
		ID          string
		TaskID      string
		UserID      string
		WorkGroupID string
		Code        string
		Title       string
		DueAt       *time.Time
	}

	rows, err := tx.Query(ctx, `
		SELECT tr.id, tr.task_id, tr.user_id, t.work_group_id, t.code, t.title, t.due_at
		FROM task_reminders tr
		JOIN tasks t ON t.id = tr.task_id
		WHERE tr.sent_at IS NULL
		  AND tr.remind_at <= NOW()
		  AND t.deleted_at IS NULL
		  AND t.status <> 'done'
		ORDER BY tr.remind_at ASC
		LIMIT 50
		FOR UPDATE OF tr SKIP LOCKED
	`)
	if err != nil {
		return err
	}

	var batch []dueReminder
	for rows.Next() {
		var r dueReminder
		if err := rows.Scan(&r.ID, &r.TaskID, &r.UserID, &r.WorkGroupID, &r.Code, &r.Title, &r.DueAt); err != nil {
			rows.Close()
			return err
		}
		batch = append(batch, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	type pushedNotif struct {
		ID        string
		UserID    string
		Kind      string
		Title     string
		Body      string
		Link      string
		CreatedAt time.Time
	}
	var toPush []pushedNotif

	for _, r := range batch {
		body := fmt.Sprintf("Reminder for [%s] %s", r.Code, r.Title)
		if r.DueAt != nil {
			body = fmt.Sprintf("%s (due %s)", body, r.DueAt.UTC().Format("Jan 02 15:04 UTC"))
		}
		link := fmt.Sprintf("/groups/%s/tasks?task=%s", r.WorkGroupID, r.TaskID)

		var nID string
		var createdAt time.Time
		if err := tx.QueryRow(ctx, `
			INSERT INTO notifications (user_id, kind, title, body, link)
			VALUES ($1, 'task_reminder', $2, $3, $4)
			RETURNING id, created_at
		`, r.UserID, "Task Deadline Reminder", body, link).Scan(&nID, &createdAt); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
			UPDATE task_reminders SET sent_at = NOW() WHERE id = $1
		`, r.ID); err != nil {
			return err
		}
		toPush = append(toPush, pushedNotif{
			ID:        nID,
			UserID:    r.UserID,
			Kind:      "task_reminder",
			Title:     "Task Deadline Reminder",
			Body:      body,
			Link:      link,
			CreatedAt: createdAt,
		})
	}

	if err := tx.Commit(ctx); err != nil {
		return err
	}

	if hub != nil {
		for _, n := range toPush {
			hub.BroadcastUser(n.UserID, "notification.created", "", map[string]any{
				"id":         n.ID,
				"kind":       n.Kind,
				"title":      n.Title,
				"body":       n.Body,
				"link":       n.Link,
				"read_at":    nil,
				"created_at": n.CreatedAt,
			})
		}
	}
	return nil
}

func pruneExpiredRecords(ctx context.Context, pool *pgxpool.Pool) {
	// Keep free/low-spec DB footprint lean by cleaning expired sessions, guest links, and >30-day trash/sent reminders.
	_, _ = pool.Exec(ctx, `DELETE FROM sessions WHERE expires_at < NOW() - INTERVAL '7 days' OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '7 days')`)
	_, _ = pool.Exec(ctx, `DELETE FROM task_reminders WHERE sent_at IS NOT NULL AND sent_at < NOW() - INTERVAL '30 days'`)
	_, _ = pool.Exec(ctx, `DELETE FROM pages WHERE deleted_at IS NOT NULL AND deleted_at < NOW() - INTERVAL '30 days'`)
	_, _ = pool.Exec(ctx, `DELETE FROM tasks WHERE deleted_at IS NOT NULL AND deleted_at < NOW() - INTERVAL '30 days'`)
	_, _ = pool.Exec(ctx, `DELETE FROM assets WHERE deleted_at IS NOT NULL AND deleted_at < NOW() - INTERVAL '30 days'`)
	_, _ = pool.Exec(ctx, `DELETE FROM guest_share_links WHERE expires_at < NOW() - INTERVAL '30 days' OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '30 days')`)
	_, _ = pool.Exec(ctx, `DELETE FROM automation_runs WHERE created_at < NOW() - INTERVAL '60 days'`)
}
