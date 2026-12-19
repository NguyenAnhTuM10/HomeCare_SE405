/**
 * Layer repository (HC-95): the only place that reads or writes `assistant_policy_chunks`. The `embedding` column is
 * a pgvector type Prisma does not know, so every query is raw SQL; vectors travel as text (`[0.1,0.2,...]`).
 */
import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { PolicyChunk } from '../domain/policy-document';

/** A passage found by the search, closest first */
export interface PolicyMatch {
  source: string;
  title: string;
  section: string;
  content: string;
  /** Cosine similarity, 1 = same meaning */
  score: number;
}

@Injectable()
export class PolicyRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Hash of every indexed chunk, to tell whether docs/policies/ changed since the last run */
  async indexedHashes(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ content_hash: string }>>`
      SELECT content_hash FROM assistant_policy_chunks`;
    return rows.map((row) => row.content_hash);
  }

  /** Swaps the whole index in one transaction, so a search never sees half of it */
  async replaceAll(chunks: Array<PolicyChunk & { embedding: number[] }>): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM assistant_policy_chunks`;
      for (const chunk of chunks) {
        await tx.$executeRaw`
          INSERT INTO assistant_policy_chunks (id, source, title, section, content, content_hash, embedding)
          VALUES (${uuidv7()}::uuid, ${chunk.source}, ${chunk.title}, ${chunk.section}, ${chunk.content},
                  ${chunk.hash}, ${toVector(chunk.embedding)}::vector)`;
      }
    });
  }

  /** The `limit` passages closest to the question, by cosine distance */
  async nearest(embedding: number[], limit: number): Promise<PolicyMatch[]> {
    const vector = toVector(embedding);
    return this.prisma.$queryRaw<PolicyMatch[]>`
      SELECT source, title, section, content, 1 - (embedding <=> ${vector}::vector) AS score
      FROM assistant_policy_chunks
      ORDER BY embedding <=> ${vector}::vector
      LIMIT ${limit}`;
  }
}

function toVector(values: number[]): string {
  return `[${values.join(',')}]`;
}

/** UUID v7 (time-ordered) like every other id; Postgres 16 has no generator and Prisma's only runs on create() */
function uuidv7(): string {
  const bytes = randomBytes(16);
  const now = BigInt(Date.now());
  for (let i = 0; i < 6; i += 1) bytes[i] = Number((now >> BigInt(8 * (5 - i))) & 0xffn);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
