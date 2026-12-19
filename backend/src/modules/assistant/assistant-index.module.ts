/**
 * Policy index of the assistant (owner: package 3, HC-95): builds the search index of docs/policies/ for the
 * support bot, by its own short-lived process (`src/assistant-index.ts`, `pnpm assistant:index`).
 */
import { Module } from '@nestjs/common';
import { EMBEDDING_PROVIDER } from './client/embedding-provider.port';
import { GeminiEmbeddingClient } from './client/gemini-embedding.client';
import { PolicyRepository } from './repository/policy.repository';
import { PolicyIndexer } from './service/policy-indexer.service';

@Module({
  providers: [
    { provide: EMBEDDING_PROVIDER, useClass: GeminiEmbeddingClient },
    PolicyRepository,
    PolicyIndexer,
  ],
})
export class AssistantIndexModule {}
