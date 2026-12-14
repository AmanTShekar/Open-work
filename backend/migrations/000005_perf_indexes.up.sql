-- Phase 3 Performance Indexes: fast message pagination, audit lookup, and session pruning

CREATE INDEX IF NOT EXISTS idx_messages_channel_root_desc
    ON messages(channel_id, created_at DESC)
    WHERE deleted_at IS NULL AND parent_message_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
    ON audit_logs(actor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
    ON sessions(expires_at);
