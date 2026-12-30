CREATE TABLE "project_message_embeddings" (
  "message_id" TEXT PRIMARY KEY REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "scope_version" INTEGER NOT NULL,
  "content_hash" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "dimensions" INTEGER NOT NULL,
  "embedding" JSONB NOT NULL
);
