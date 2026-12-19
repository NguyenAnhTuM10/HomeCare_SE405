import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { EMBEDDING_PROVIDER, type EmbeddingProvider } from '../client/embedding-provider.port';
import { chunkPolicyDocument, type PolicyChunk } from '../domain/policy-document';
import { PolicyRepository } from '../repository/policy.repository';

/** README.md of docs/policies/ explains how to write a policy; it is not a policy */
const NOT_INDEXED = new Set(['README.md']);

export interface PolicyIndexResult {
  documents: number;
  chunks: number;
  /** False when docs/policies/ is the same as the last run: nothing was embedded or written */
  changed: boolean;
}

/**
 * Builds the policy search index from docs/policies/*.md (HC-95, `pnpm assistant:index`). Run again after every
 * change to a policy. Every chunk is embedded again on a change (a few dozen texts, one batch call), and the
 * table is replaced in one transaction.
 */
@Injectable()
export class PolicyIndexer {
  constructor(
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProvider,
    private readonly policies: PolicyRepository,
  ) {}

  async index(directory: string): Promise<PolicyIndexResult> {
    const files = (await readdir(directory))
      .filter((name) => name.endsWith('.md') && !NOT_INDEXED.has(name))
      .sort();
    const chunks: PolicyChunk[] = [];
    for (const file of files) {
      chunks.push(...chunkPolicyDocument(file, await readFile(join(directory, file), 'utf8')));
    }
    if (chunks.length === 0) {
      throw new Error(`Không có mục "## " nào để chỉ mục trong ${directory}`);
    }

    const indexed = await this.policies.indexedHashes();
    const same =
      indexed.length === chunks.length &&
      new Set(indexed).size === new Set([...indexed, ...chunks.map((c) => c.hash)]).size;
    if (same) return { documents: files.length, chunks: chunks.length, changed: false };

    const vectors = await this.embeddings.embedDocuments(
      chunks.map(({ title, section, content }) => ({ title, text: `${section}\n\n${content}` })),
    );
    await this.policies.replaceAll(chunks.map((chunk, i) => ({ ...chunk, embedding: vectors[i] })));
    return { documents: files.length, chunks: chunks.length, changed: true };
  }
}
