-- CreateEnum
CREATE TYPE "TokenUsageSource" AS ENUM ('chat', 'compaction', 'session_title', 'memory_embedding');

-- CreateTable
CREATE TABLE "token_usage_records" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "session_id" TEXT,
    "run_id" TEXT,
    "round_sequence" INTEGER,
    "source" "TokenUsageSource" NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "prompt_tokens" INTEGER NOT NULL,
    "completion_tokens" INTEGER NOT NULL,
    "cached_tokens" INTEGER NOT NULL DEFAULT 0,
    "total_tokens" INTEGER NOT NULL,
    "is_estimated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "token_usage_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "token_usage_records_user_id_created_at_idx" ON "token_usage_records"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "token_usage_records_created_at_idx" ON "token_usage_records"("created_at" DESC);

-- CreateIndex
CREATE INDEX "token_usage_records_run_id_idx" ON "token_usage_records"("run_id");
