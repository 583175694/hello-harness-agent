-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "move_id" TEXT,
ADD COLUMN     "move_target_id" TEXT,
ADD COLUMN     "removing_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "sandbox_instances" ADD COLUMN     "input_sizes" JSONB,
ADD COLUMN     "mount_id" TEXT,
ADD COLUMN     "staged_project_file_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "files" ADD COLUMN     "copy_key" TEXT,
ADD COLUMN     "removing_at" TIMESTAMP(3),
ADD COLUMN     "source_file_id" TEXT,
ADD COLUMN     "source_session_id" TEXT,
ADD COLUMN     "source_snapshot" JSONB;

-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN "snapshot_project_id" TEXT, ADD COLUMN     "staged_project_file_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "project_deletions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "manifest" JSONB,
    "status" TEXT NOT NULL DEFAULT 'deleting',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "project_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_deletions_project_id_key" ON "project_deletions"("project_id");

-- CreateIndex
CREATE INDEX "project_deletions_status_next_attempt_at_idx" ON "project_deletions"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "sessions_move_target_id_idx" ON "sessions"("move_target_id");

-- CreateIndex
CREATE INDEX "files_source_session_id_status_idx" ON "files"("source_session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "files_project_id_copy_key_key" ON "files"("project_id", "copy_key");

-- 同一锁序用于 HTTP 写入和后台任务。先读归属，按项目、会话加锁后复核。
CREATE FUNCTION workspace_lock_session(sid text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE pid text;
BEGIN
  SELECT project_id INTO pid FROM sessions WHERE id=sid;
  IF pid IS NOT NULL THEN
    PERFORM id FROM projects WHERE id=pid AND deleting_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORKSPACE_BUSY'; END IF;
  END IF;
  PERFORM id FROM sessions WHERE id=sid AND project_id IS NOT DISTINCT FROM pid
    AND move_id IS NULL AND removing_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKSPACE_BUSY'; END IF;
END $$;

CREATE FUNCTION workspace_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid text;
BEGIN
  IF TG_TABLE_NAME='artifact_shares' THEN
    SELECT session_id INTO sid FROM artifacts WHERE id=NEW.artifact_id;
  ELSIF TG_TABLE_NAME='files' THEN
    IF NEW.session_id IS NULL AND NEW.project_id IS NULL THEN RETURN NEW; END IF;
    IF NEW.project_id IS NOT NULL THEN
      PERFORM id FROM projects WHERE id=NEW.project_id AND deleting_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'WORKSPACE_BUSY'; END IF;
      RETURN NEW;
    END IF;
    sid := NEW.session_id;
  ELSE
    sid := NEW.session_id;
  END IF;
  PERFORM workspace_lock_session(sid);
  IF TG_TABLE_NAME='artifact_series' THEN
    SELECT session_id INTO sid FROM artifacts WHERE id=NEW.current_artifact_id;
    IF sid<>NEW.session_id THEN PERFORM workspace_lock_session(sid); END IF;
  END IF;
  IF TG_TABLE_NAME='artifacts' THEN
    FOR sid IN SELECT DISTINCT session_id FROM artifacts
      WHERE id IN (NEW.parent_artifact_id,NEW.source_artifact_id) AND session_id<>NEW.session_id
      ORDER BY session_id
    LOOP PERFORM workspace_lock_session(sid); END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER workspace_file BEFORE INSERT OR UPDATE OF status ON files
  FOR EACH ROW WHEN (NEW.status IN ('processing','ready')) EXECUTE FUNCTION workspace_write_guard();
CREATE TRIGGER workspace_share BEFORE INSERT OR UPDATE ON artifact_shares
  FOR EACH ROW WHEN (NEW.revoked_at IS NULL) EXECUTE FUNCTION workspace_write_guard();
CREATE TRIGGER workspace_artifact BEFORE INSERT OR UPDATE OF parent_artifact_id,source_artifact_id ON artifacts
  FOR EACH ROW WHEN (NEW.parent_artifact_id IS NOT NULL OR NEW.source_artifact_id IS NOT NULL)
  EXECUTE FUNCTION workspace_write_guard();
CREATE TRIGGER workspace_artifact_create BEFORE INSERT ON artifacts
  FOR EACH ROW WHEN (NEW.parent_artifact_id IS NULL AND NEW.source_artifact_id IS NULL)
  EXECUTE FUNCTION workspace_write_guard();
CREATE TRIGGER workspace_report BEFORE INSERT ON reports FOR EACH ROW EXECUTE FUNCTION workspace_write_guard();
CREATE TRIGGER workspace_series BEFORE INSERT OR UPDATE OF current_artifact_id ON artifact_series
  FOR EACH ROW WHEN (NEW.current_artifact_id IS NOT NULL) EXECUTE FUNCTION workspace_write_guard();
CREATE TRIGGER workspace_sandbox BEFORE INSERT OR UPDATE OF provider_sandbox_id ON sandbox_instances
  FOR EACH ROW EXECUTE FUNCTION workspace_write_guard();
CREATE TRIGGER workspace_pending BEFORE INSERT ON pending_user_inputs FOR EACH ROW EXECUTE FUNCTION workspace_write_guard();
CREATE TRIGGER workspace_run BEFORE INSERT ON agent_runs FOR EACH ROW EXECUTE FUNCTION workspace_write_guard();

-- 在任何级联开始之前取快照。清单没有指向业务表的外键。
CREATE FUNCTION workspace_manifest(pid text) RETURNS jsonb LANGUAGE sql AS $$
  WITH scoped AS (SELECT id FROM sessions WHERE project_id=pid),
  objects AS (
    SELECT project_id AS project,session_id AS session,id FROM files
      WHERE project_id=pid OR session_id IN (SELECT id FROM scoped)
    UNION
    SELECT CASE WHEN scope_kind='project' THEN session_id END,
           CASE WHEN scope_kind='session' THEN session_id END,file_id
      FROM file_cleanup_tasks WHERE status<>'completed' AND
      ((scope_kind='project' AND session_id=pid) OR
       (scope_kind='session' AND session_id IN (SELECT id FROM scoped)))
  ), prefixes AS (
    SELECT id FROM agent_runs WHERE session_id IN (SELECT id FROM scoped)
    UNION SELECT coalesce(run_id,id) FROM messages WHERE role='assistant' AND session_id IN (SELECT id FROM scoped)
  )
  SELECT jsonb_build_object(
    'files',ARRAY(SELECT jsonb_build_object('projectId',project,'sessionId',session,'fileId',id) FROM objects),
    'runs',ARRAY(SELECT id FROM prefixes),
    'sandboxes',ARRAY(SELECT jsonb_build_object('sessionId',session_id,'providerSandboxId',provider_sandbox_id,'mountId',mount_id)
      FROM sandbox_instances WHERE session_id IN (SELECT id FROM scoped)))
$$;

CREATE FUNCTION workspace_before_user_delete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pid text;
BEGIN
  FOR pid IN SELECT id FROM projects WHERE user_id=OLD.id ORDER BY id FOR UPDATE LOOP
    IF EXISTS (SELECT FROM sessions s WHERE (s.project_id=pid OR s.move_target_id=pid)
        AND (s.move_id IS NOT NULL OR s.removing_at IS NOT NULL OR
          EXISTS (SELECT FROM agent_runs WHERE session_id=s.id AND status IN ('queued','running','cancel_requested'))))
      OR EXISTS (SELECT FROM files WHERE status='processing' AND
        (project_id=pid OR session_id IN (SELECT id FROM sessions WHERE project_id=pid)))
      THEN RAISE EXCEPTION 'WORKSPACE_BUSY'; END IF;
    INSERT INTO project_deletions(id,project_id,user_id,status,manifest,deleted_at)
      VALUES(gen_random_uuid()::text,pid,OLD.id,'cleaning',workspace_manifest(pid),now())
      ON CONFLICT(project_id) DO UPDATE SET status='cleaning',manifest=excluded.manifest,deleted_at=now();
  END LOOP;
  UPDATE artifacts SET source_artifact_id=NULL,parent_artifact_id=NULL WHERE user_id=OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER workspace_user_delete BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION workspace_before_user_delete();
