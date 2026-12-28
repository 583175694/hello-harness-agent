-- DropIndex
DROP INDEX "file_cleanup_tasks_session_id_file_id_key";

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "project_id" TEXT;

-- AlterTable
ALTER TABLE "files" ADD COLUMN     "project_id" TEXT,
ALTER COLUMN "session_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "file_cleanup_tasks" ADD COLUMN     "scope_kind" TEXT NOT NULL DEFAULT 'session';

-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN     "project_context_version" INTEGER,
ADD COLUMN     "project_file_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "read_project_file_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "instructions" TEXT NOT NULL DEFAULT '',
    "icon" TEXT,
    "color" TEXT,
    "use_user_memory" BOOLEAN NOT NULL DEFAULT false,
    "context_version" INTEGER NOT NULL DEFAULT 1,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "deleting_at" TIMESTAMP(3),
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "projects_user_id_is_archived_last_activity_at_idx" ON "projects"("user_id", "is_archived", "last_activity_at" DESC);

-- CreateIndex
CREATE INDEX "sessions_user_id_project_id_updated_at_idx" ON "sessions"("user_id", "project_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "files_project_id_status_idx" ON "files"("project_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "file_cleanup_tasks_scope_kind_session_id_file_id_key" ON "file_cleanup_tasks"("scope_kind", "session_id", "file_id");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE files ADD CONSTRAINT files_scope_xor_check
  CHECK ((session_id IS NOT NULL AND project_id IS NULL)
      OR (session_id IS NULL AND project_id IS NOT NULL));
