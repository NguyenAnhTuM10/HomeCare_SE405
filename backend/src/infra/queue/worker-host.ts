/**
 * Khởi động `Worker` BullMQ cho từng processor, nhưng chỉ khi `APP_ROLE=worker` (HC-86, PR #38).
 * Nằm trong kernel, được `CoreModule` nạp cho cả api lẫn worker; gọi `IdempotentProcessor.process`
 * khi có job và đăng ký worker vào `QueueRegistry` để đóng đúng thứ tự khi tắt.
 */
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { Worker } from 'bullmq';
import type { z } from 'zod';
import { AppConfig } from '../../common/config/app-config';
import { IdempotentProcessor } from './idempotent-processor';
import { QUEUE_CONNECTION, type QueueConnection } from './queue.constants';
import { QueueRegistry } from './queue.registry';

/**
 * Starts one BullMQ `Worker` per `IdempotentProcessor` provider found in the application, but
 * ONLY when APP_ROLE=worker. API replicas therefore only hold producer-side Queues, and a job is
 * executed by the worker process regardless of how many API replicas enqueue it.
 */
@Injectable()
export class WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorkerHost.name);
  private readonly started: Worker[] = [];

  constructor(
    private readonly config: AppConfig,
    private readonly discovery: DiscoveryService,
    private readonly registry: QueueRegistry,
    @Inject(QUEUE_CONNECTION) private readonly connection: QueueConnection,
  ) {}

  /** Number of BullMQ workers running in this process (always 0 outside the worker role). */
  get workerCount(): number {
    return this.started.length;
  }

  onApplicationBootstrap(): void {
    // Cổng role: production chạy 3 replica API sau Nginx. Nếu replica API cũng chạy Worker thì job
    // bị xử lý ở nơi ngẫu nhiên và số worker phụ thuộc số replica. Vì vậy chỉ process `worker`
    // xử lý job; API chỉ giữ `Queue` (phía producer) để thêm job.
    if (this.config.get('APP_ROLE') !== 'worker') return;

    // Auto-discovery: quét mọi provider đã đăng ký trong app, cái nào kế thừa `IdempotentProcessor`
    // thì tự có worker. Module nghiệp vụ chỉ cần khai báo processor trong `providers`, không phải
    // nhớ đăng ký ở đâu khác.
    for (const { instance } of this.discovery.getProviders()) {
      if (instance instanceof IdempotentProcessor) this.start(instance);
    }
  }

  private start(processor: IdempotentProcessor<z.ZodType>): void {
    // Mỗi processor = một Worker nghe đúng queue của nó; dùng chung connection ioredis của kernel.
    const worker = new Worker(processor.queueName, (job) => processor.process(job), {
      connection: this.connection,
      prefix: this.config.get('QUEUE_PREFIX'),
      concurrency: processor.concurrency,
    });
    // Without a listener an 'error' event (e.g. Redis down) would crash the process.
    worker.on('error', (err) =>
      this.logger.error({ err, queue: processor.queueName }, 'Worker error'),
    );
    // Đăng ký vào registry để lúc tắt app worker được đóng TRƯỚC (cho job đang chạy kịp xong).
    this.started.push(this.registry.trackWorker(worker));
    this.logger.log(`Worker started for queue "${processor.queueName}"`);
  }
}
