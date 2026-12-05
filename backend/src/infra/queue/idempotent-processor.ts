import { Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import type { z } from 'zod';
import { queueJobDuration, queueJobsTotal } from './queue.metrics';

/**
 * Template method for every job handler. Subclasses declare the queue, the payload schema and
 * `handle`; this class owns everything around it:
 *  - payload validation (bad payload -> UnrecoverableError, never retried),
 *  - structured logging with jobId / attempt, metrics,
 *  - retries: errors are rethrown so BullMQ applies the queue's attempts/backoff.
 *
 * `handle` runs at least once (a crash after the side effect but before the ack repeats it),
 * so it MUST be idempotent: guard on the business state (e.g. "only expire if still PENDING"),
 * ideally inside the same DB transaction as the change. Subclasses are plain providers listed in
 * a module; the worker host discovers them and starts a `Worker` only in the `worker` role.
 */
export abstract class IdempotentProcessor<TSchema extends z.ZodType> {
  abstract readonly queueName: string;
  abstract readonly schema: TSchema;
  /** Jobs processed in parallel by one worker process */
  readonly concurrency: number = 5;

  protected readonly logger = new Logger(this.constructor.name);

  protected abstract handle(data: z.output<TSchema>, job: Job): Promise<void>;

  async process(job: Job): Promise<void> {
    const labels = { queue: this.queueName, job: job.name };
    const context = { jobId: job.id, job: job.name, attempt: job.attemptsMade + 1 };

    const parsed = this.schema.safeParse(job.data);
    if (!parsed.success) {
      queueJobsTotal.inc({ ...labels, outcome: 'invalid' });
      this.logger.error({ ...context, issues: parsed.error.issues }, 'Job payload is invalid');
      throw new UnrecoverableError(`Invalid payload for ${job.name}: ${parsed.error.message}`);
    }

    const stop = queueJobDuration.startTimer(labels);
    try {
      await this.handle(parsed.data, job);
      queueJobsTotal.inc({ ...labels, outcome: 'completed' });
      this.logger.log(context, 'Job completed');
    } catch (err) {
      queueJobsTotal.inc({ ...labels, outcome: 'failed' });
      this.logger.warn({ ...context, err }, 'Job attempt failed');
      throw err;
    } finally {
      stop();
    }
  }
}
