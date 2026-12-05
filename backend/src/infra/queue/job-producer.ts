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
  if (queue.name !== job.queueName) {
    throw new Error(`Job "${job.name}" belongs to queue "${job.queueName}", not "${queue.name}"`);
  }
  if (!options.jobId) throw new Error(`Job "${job.name}" needs a deterministic jobId`);
  const payload = job.schema.parse(data);
  const added = await queue.add(job.name, payload, options);
  return added.id ?? options.jobId;
}
