import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import type { Queue, Worker } from 'bullmq';
import { QUEUE_CONNECTION, type QueueConnection } from './queue.constants';

/**
 * Tracks every Queue/Worker this process opened so they are closed in the right order on
 * shutdown (workers first, so in-flight jobs finish; then queues; the shared connection last).
 */
@Injectable()
export class QueueRegistry implements OnApplicationShutdown {
  private readonly logger = new Logger(QueueRegistry.name);
  private readonly queues: Queue[] = [];
  private readonly workers: Worker[] = [];

  constructor(@Inject(QUEUE_CONNECTION) private readonly connection: QueueConnection) {}

  trackQueue(queue: Queue): Queue {
    this.queues.push(queue);
    return queue;
  }

  trackWorker(worker: Worker): Worker {
    this.workers.push(worker);
    return worker;
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close().catch((err) => this.warn(err))));
    await Promise.all(
      this.queues.map((q) =>
        q
          .waitUntilReady()
          .then(() => q.close())
          .catch((err) => this.warn(err)),
      ),
    );
    await this.connection.quit().catch(() => this.connection.disconnect());
  }

  private warn(err: unknown): void {
    this.logger.warn({ err }, 'Failed to close a queue resource');
  }
}
