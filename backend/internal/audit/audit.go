package audit

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Entry describes an immutable security or workspace audit event.
type Entry struct {
	ActorID     string
	WorkGroupID string
	Action      string
	TargetType  string
	TargetID    string
	Metadata    map[string]any
	IPAddress   string
}

// Log writes an append-only audit record. Failures are non-blocking only when caller chooses,
// though errors are returned so sensitive flows can inspect them.
func Log(ctx context.Context, pool *pgxpool.Pool, e Entry) error {
	metaBytes := []byte("{}")
	if len(e.Metadata) > 0 {
		if b, err := json.Marshal(e.Metadata); err == nil {
			metaBytes = b
		}
	}

	var actorPtr, groupPtr *string
	if e.ActorID != "" {
		actorPtr = &e.ActorID
	}
	if e.WorkGroupID != "" {
		groupPtr = &e.WorkGroupID
	}

	_, err := pool.Exec(ctx, `
		INSERT INTO audit_logs (actor_id, work_group_id, action, target_type, target_id, metadata_json, ip_address)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, actorPtr, groupPtr, e.Action, e.TargetType, e.TargetID, metaBytes, e.IPAddress)
	return err
}
