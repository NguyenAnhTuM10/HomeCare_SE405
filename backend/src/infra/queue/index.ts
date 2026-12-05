/** Public API of the queue kernel. Business modules import only from here. */
export { QueueModule, type RegisterQueueOptions } from './queue.module';
export { InjectQueue } from './inject-queue.decorator';
export { IdempotentProcessor } from './idempotent-processor';
export { defineJob, jobIdOf, type JobDefinition } from './job-definition';
export { enqueue, type EnqueueOptions } from './job-producer';
export { WorkerHost } from './worker-host';
export { getQueueToken, QUEUE_CONNECTION } from './queue.constants';
