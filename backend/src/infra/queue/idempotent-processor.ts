/**
 * Lớp nền (Template method) của MỌI processor xử lý job, thuộc kernel `infra/queue` (HC-86, PR #38).
 * Lớp này lo phần "xung quanh": validate payload, log, metric, ném lỗi để BullMQ retry;
 * lớp con (module nghiệp vụ) chỉ viết hàm `handle`. Được `WorkerHost` gọi (chỉ trong role worker).
 */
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
// [GoF: Template Method] Template method = `process` (khung cố định: validate -> handle -> log/metric -> ném lỗi);
// primitive operation = `handle` (abstract, lớp con cài đặt). Vì sao: mọi job đều validate/đo metric/retry giống
// nhau, lớp con chỉ viết phần nghiệp vụ nên không thể quên các bước chung.
// Template method: `process` là khung cố định (validate -> handle -> log/metric -> ném lỗi),
// `handle` là bước biến đổi do lớp con cài đặt. Lớp con không thể quên validate hay đo metric.
export abstract class IdempotentProcessor<TSchema extends z.ZodType> {
  // Hai thuộc tính abstract: lớp con phải khai báo queue nó nghe và schema zod của payload.
  abstract readonly queueName: string;
  abstract readonly schema: TSchema;
  /** Jobs processed in parallel by one worker process */
  readonly concurrency: number = 5;

  protected readonly logger = new Logger(this.constructor.name);

  // Bước duy nhất lớp con phải viết (phần "biến đổi" của Template method); phải idempotent.
  protected abstract handle(data: z.output<TSchema>, job: Job): Promise<void>;

  // Khung xử lý một job, `WorkerHost` gọi hàm này cho mỗi job BullMQ giao tới.
  async process(job: Job): Promise<void> {
    const labels = { queue: this.queueName, job: job.name };
    const context = { jobId: job.id, job: job.name, attempt: job.attemptsMade + 1 };

    // Validate lần 2 ở phía worker (producer đã validate trong `enqueue`): payload trong Redis có thể
    // đến từ producer cũ/lỗi, nên không tin dữ liệu chỉ vì nó nằm trong queue.
    const parsed = this.schema.safeParse(job.data);
    if (!parsed.success) {
      // Payload sai là lỗi vĩnh viễn: thử lại bao nhiêu lần cũng sai. `UnrecoverableError` báo BullMQ
      // chuyển job sang failed NGAY, bỏ qua attempts/backoff, khỏi tốn 5 lần retry vô ích.
      queueJobsTotal.inc({ ...labels, outcome: 'invalid' });
      this.logger.error({ ...context, issues: parsed.error.issues }, 'Job payload is invalid');
      throw new UnrecoverableError(`Invalid payload for ${job.name}: ${parsed.error.message}`);
    }

    // Đo thời gian chạy `handle`; `stop()` nằm trong finally nên dù thành công hay lỗi đều được ghi.
    const stop = queueJobDuration.startTimer(labels);
    try {
      await this.handle(parsed.data, job);
      queueJobsTotal.inc({ ...labels, outcome: 'completed' });
      this.logger.log(context, 'Job completed');
    } catch (err) {
      queueJobsTotal.inc({ ...labels, outcome: 'failed' });
      this.logger.warn({ ...context, err }, 'Job attempt failed');
      // Ném lại (không nuốt lỗi) để BullMQ biết attempt này thất bại và lên lịch retry theo backoff mũ
      // của queue. Nếu nuốt lỗi, job coi như xong và việc nghiệp vụ mất luôn (lỗi âm thầm).
      throw err;
    } finally {
      stop();
    }
  }
}
