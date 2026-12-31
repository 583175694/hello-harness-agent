ALTER TABLE projects
  ADD COLUMN memory_mode text CHECK (memory_mode IN ('default', 'project_only')),
  ADD COLUMN policy_version integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT project_memory_compat CHECK (memory_mode IS NULL OR use_user_memory = (memory_mode = 'default'));
ALTER TABLE sessions ADD COLUMN scope_version integer NOT NULL DEFAULT 1;
ALTER TABLE agent_runs ADD COLUMN history_snapshot jsonb;
CREATE TABLE retrieval_settings (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  history_enabled boolean NOT NULL DEFAULT false,
  attachment_enabled boolean NOT NULL DEFAULT false,
  settings_version integer NOT NULL DEFAULT 1
);
CREATE INDEX messages_user_history ON messages(user_id, created_at DESC);
