/**
 * Phía producer: validate payload rồi thêm job vào queue (HC-86, PR #38). Module nghiệp vụ (hoặc
 * controller demo) gọi hàm này; processor ở worker sẽ nhận job.
 */
import type { JobsOptions, Queue } from 'bullmq';
import type { z } from 'zod';
import type { JobDefinition } from './job-definition';

export interface EnqueueOptions extends Omit<JobsOptions, 'jobId'> {
  /**
   * Required, deterministic (see `jobIdOf`). Adding a job whose id already exists is a no-op,
   * which is what makes "enqueue twice" safe.
   */
  jobId: string;
}

/**
 * Validates the payload against the job's schema, then adds it to the queue.
 * Throws a ZodError for a bad payload so the bug surfaces at the call site, not in the worker.
 */
export async function enqueue<TSchema extends z.ZodType>(
  queue: Queue,
  job: JobDefinition<TSchema>,
  data: z.input<TSchema>,
  options: EnqueueOptions,
): Promise<string> {
  // Chặn gửi nhầm job vào queue khác (processor của queue đó sẽ không hiểu payload).
  if (queue.name !== job.queueName) {
    throw new Error(`Job "${job.name}" belongs to queue "${job.queueName}", not "${queue.name}"`);
  }
  // Bắt buộc có jobId xác định: không có thì mỗi lần gọi tạo một job mới và mất tính idempotent.
  if (!options.jobId) throw new Error(`Job "${job.name}" needs a deterministic jobId`);
  // Validate ở phía producer: bug hiện ngay chỗ gọi (ném ZodError) thay vì chết âm thầm trong worker.
  const payload = job.schema.parse(data);
  // Thêm job trùng jobId là no-op (BullMQ trả job cũ) nên gọi hai lần không tạo hai job.
  const added = await queue.add(job.name, payload, options);
  return added.id ?? options.jobId;
}
