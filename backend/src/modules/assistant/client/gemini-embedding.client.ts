import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../../common/config/app-config';
import { assistantNotConfigured, assistantUnavailable } from '../domain/assistant-errors';
import {
  EMBEDDING_DIMENSIONS,
  type EmbeddingDocument,
  type EmbeddingProvider,
} from './embedding-provider.port';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
/** Most texts in one `batchEmbedContents` call */
const MAX_BATCH = 100;
/** One call must end within this: a search runs inside a turn of the agent */
const TIMEOUT_MS = 15_000;

type TaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

interface EmbedRequest {
  model: string;
  content: { parts: Array<{ text: string }> };
  taskType: TaskType;
  title?: string;
  outputDimensionality: number;
}

interface BatchResponse {
  embeddings?: Array<{ values?: number[] }>;
  error?: { status?: string };
}

/**
 * Gemini embeddings over plain `fetch` (no SDK), like `GeminiClient`: `batchEmbedContents` with the retrieval task
 * types, reduced to `EMBEDDING_DIMENSIONS`. Same key as the chat model, read per call, only ever in a header.
 */
@Injectable()
export class GeminiEmbeddingClient implements EmbeddingProvider {
  private readonly logger = new Logger(GeminiEmbeddingClient.name);

  constructor(private readonly config: AppConfig) {}

  async embedDocuments(documents: EmbeddingDocument[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let start = 0; start < documents.length; start += MAX_BATCH) {
      const batch = documents.slice(start, start + MAX_BATCH);
      vectors.push(
        ...(await this.embed(
          batch.map(({ title, text }) => ({ text, title })),
          'RETRIEVAL_DOCUMENT',
        )),
      );
    }
    return vectors;
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embed([{ text }], 'RETRIEVAL_QUERY');
    return vector;
  }

  private async embed(
    texts: Array<{ text: string; title?: string }>,
    taskType: TaskType,
  ): Promise<number[][]> {
    const apiKey = this.config.get('AI_API_KEY');
    if (!apiKey) {
      throw assistantNotConfigured();
    }
    const model = `models/${this.config.get('AI_EMBEDDING_MODEL')}`;
    const requests: EmbedRequest[] = texts.map(({ text, title }) => ({
      model,
      content: { parts: [{ text }] },
      taskType,
      ...(title && { title }),
      outputDimensionality: EMBEDDING_DIMENSIONS,
    }));

    let response: Response;
    try {
      response = await fetch(`${BASE_URL}/${model}:batchEmbedContents`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ requests }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(
        `Gemini embedding request failed: ${error instanceof Error ? error.name : 'unknown'}`,
      );
      throw assistantUnavailable();
    }

    const body = (await response.json().catch(() => ({}))) as BatchResponse;
    if (!response.ok) {
      // Same rule as GeminiClient: only the status is logged; 429 and 5xx pass with time, other 4xx need a fix
      const message =
        `Gemini embedding answered HTTP ${response.status} ${body.error?.status ?? ''}`.trim();
      if (response.status === 429 || response.status >= 500) this.logger.warn(message);
      else this.logger.error(message);
      throw assistantUnavailable();
    }

    const vectors = (body.embeddings ?? []).map((embedding) => embedding.values ?? []);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)) {
      this.logger.error(
        `Gemini embedding returned ${vectors.length} vectors for ${texts.length} texts, sizes ${[...new Set(vectors.map((v) => v.length))].join(',')}`,
      );
      throw assistantUnavailable();
    }
    return vectors;
  }
}
