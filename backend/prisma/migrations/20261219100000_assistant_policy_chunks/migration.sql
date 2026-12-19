-- HC-95: policy search (RAG). pgvector is not managed by the Prisma schema: the extension is created here.
-- The Postgres image must ship pgvector (infra/docker-compose.yml, CI: pgvector/pgvector:pg16).
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateTable
CREATE TABLE "assistant_policy_chunks" (
    "id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "embedding" vector(768) NOT NULL,
    "indexed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_policy_chunks_pkey" PRIMARY KEY ("id")
);
