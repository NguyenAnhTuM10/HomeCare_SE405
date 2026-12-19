-- HC-95: policy search (RAG). pgvector is not managed by the Prisma schema: the extension is created here.
-- The Postgres image must ship pgvector (infra/docker-compose.yml, CI: pgvector/pgvector:pg16).
-- Pinned to "public" and the type is schema-qualified: a migration run into another schema
-- (test/booking-transition.e2e-spec.ts) must still find the type of the existing extension.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

-- CreateTable
CREATE TABLE "assistant_policy_chunks" (
    "id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "embedding" public.vector(768) NOT NULL,
    "indexed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_policy_chunks_pkey" PRIMARY KEY ("id")
);
