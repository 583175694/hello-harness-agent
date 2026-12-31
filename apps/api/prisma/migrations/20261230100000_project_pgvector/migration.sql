BEGIN;
CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE project_message_embeddings ADD COLUMN project_id text REFERENCES projects(id)
  ON UPDATE CASCADE ON DELETE CASCADE;
UPDATE project_message_embeddings e SET project_id = s.project_id
FROM messages m JOIN sessions s ON s.id = m.session_id
WHERE e.message_id = m.id AND e.scope_version = s.scope_version
  AND s.move_id IS NULL AND m.role = 'user' AND m.kind = 'user_message';
DELETE FROM project_message_embeddings
WHERE project_id IS NULL OR dimensions <> 2560 OR jsonb_array_length(embedding) <> 2560;
ALTER TABLE project_message_embeddings ALTER COLUMN project_id SET NOT NULL;
CREATE INDEX project_message_embeddings_project_id_idx ON project_message_embeddings(project_id);

-- Serialize writers on the project row before inserting and pruning. At most 100
-- rows from any one session can be excluded from the newest 200 cached rows.
CREATE FUNCTION prune_project_embeddings(target text) RETURNS void LANGUAGE sql AS $$
  WITH ranked AS (
    SELECT m.id, m.created_at, row_number() OVER (
      PARTITION BY m.session_id ORDER BY m.created_at DESC, m.id DESC
    ) AS position
    FROM project_message_embeddings e JOIN messages m ON m.id = e.message_id
    WHERE e.project_id = target
  ), retained AS (
    SELECT id FROM ranked WHERE position <= 100 ORDER BY created_at DESC, id DESC LIMIT 200
  )
  DELETE FROM project_message_embeddings
  WHERE project_id = target AND message_id NOT IN (SELECT id FROM retained);
$$;
SELECT prune_project_embeddings(project_id)
FROM (SELECT DISTINCT project_id FROM project_message_embeddings) projects_with_cache;

ALTER TABLE project_message_embeddings ALTER COLUMN embedding TYPE vector(2560)
  USING embedding::text::vector(2560);
COMMIT;
