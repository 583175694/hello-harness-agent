-- Preserve saved preferences, including explicit opt-outs.
ALTER TABLE retrieval_settings
  ALTER COLUMN history_enabled SET DEFAULT true,
  ALTER COLUMN attachment_enabled SET DEFAULT true;
