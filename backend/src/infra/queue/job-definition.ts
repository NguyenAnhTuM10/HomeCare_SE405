/**
 * Hợp đồng của một loại job (queue nào, tên gì, payload ra sao) và hàm dựng `jobId` (HC-86, PR #38).
 * Dùng chung cho producer (`enqueue`) và processor để hai phía không lệch schema.
 */
import type { z } from 'zod';

/**
 * Contract of one kind of job, shared by the producer (validates before enqueue) and the
 * processor (validates again before running): which queue, which job name, which payload.
 */
export interface JobDefinition<TSchema extends z.ZodType = z.ZodType> {
  readonly queueName: string;
  /** Dotted name, e.g. `payment.expire` */
  readonly name: string;
  readonly schema: TSchema;
}

// Hàm nhận dạng: không làm gì lúc chạy, chỉ giúp TypeScript suy luận kiểu payload từ schema.
export function defineJob<TSchema extends z.ZodType>(
  definition: JobDefinition<TSchema>,
): JobDefinition<TSchema> {
  return definition;
}

/**
 * Builds a deterministic job id from stable business keys: `jobIdOf('payment.expire', paymentId)`.
 * BullMQ rejects ids that are integers or contain ':' so parts are joined with '.'.
 */
export function jobIdOf(...parts: Array<string | number>): string {
  // `jobId` phải XÁC ĐỊNH (cùng khóa nghiệp vụ -> cùng id) để BullMQ nhận ra job trùng và bỏ qua,
  // làm cho enqueue hai lần vẫn an toàn. Dùng '.' vì BullMQ cấm id là số nguyên và cấm ':'.
  const id = parts.join('.');
  if (id.includes(':')) throw new Error(`Job id must not contain ':' (got "${id}")`);
  return id;
}
