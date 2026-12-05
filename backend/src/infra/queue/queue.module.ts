/**
 * Module cấu hình hàng đợi job dùng chung (BullMQ trên Redis), thuộc shared kernel (HC-86, PR #38).
 * `forRoot()` được `CoreModule` nạp một lần; module nghiệp vụ gọi `registerQueue()` để có `Queue`
 * rồi `enqueue` job. Spec: docs/specs/queue.md.
 */
import { DynamicModule, Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DiscoveryModule } from '@nestjs/core';
import { Queue, type JobsOptions } from 'bullmq';
import Redis from 'ioredis';
import { AppConfig } from '../../common/config/app-config';
import type { Env } from '../../common/config/env.schema';
import { getQueueToken, QUEUE_CONNECTION } from './queue.constants';
import { QueueRegistry } from './queue.registry';
import { WorkerHost } from './worker-host';

export interface RegisterQueueOptions {
  /** Queue name; no ':' allowed. One processor per queue. */
  name: string;
  /** Merged over the module defaults (attempts from QUEUE_DEFAULT_ATTEMPTS, exponential 1s backoff). */
  defaultJobOptions?: JobsOptions;
}

/**
 * Shared job queue on Redis (BullMQ). Registry pattern:
 *  - `QueueModule.forRoot()` once (in CoreModule): connection, registry, worker host.
 *  - `QueueModule.registerQueue({ name })` in any module that enqueues; inject with `@InjectQueue(name)`.
 *  - Processors are providers extending `IdempotentProcessor`; the worker host runs them in the worker role only.
 */
// @Global để mọi module dùng được connection/registry mà không phải import lại.
@Global()
@Module({})
export class QueueModule {
  // Gọi MỘT lần ở CoreModule: tạo connection dùng chung, registry và worker host.
  static forRoot(): DynamicModule {
    return {
      module: QueueModule,
      imports: [DiscoveryModule],
      providers: [
        // Connection ioredis RIÊNG cho BullMQ (không dùng chung với REDIS của cache/rate limit vì
        // BullMQ cần cấu hình khác và dùng lệnh chặn).
        {
          provide: QUEUE_CONNECTION,
          inject: [ConfigService],
          useFactory: (config: ConfigService<Env, true>) =>
            new Redis(config.get('REDIS_URL', { infer: true }), {
              maxRetriesPerRequest: null, // required by BullMQ blocking commands
              connectionName: `homecare-queue-${config.get('APP_ROLE', { infer: true })}`,
            }),
        },
        // Registry và WorkerHost có mặt ở cả hai role, nhưng WorkerHost tự quyết có chạy worker không.
        QueueRegistry,
        WorkerHost,
      ],
      exports: [QUEUE_CONNECTION, QueueRegistry, WorkerHost],
    };
  }

  // Mỗi module sở hữu queue gọi hàm này; kết quả là provider `Queue` inject bằng `@InjectQueue(name)`.
  // Cả api lẫn worker đều có Queue (để enqueue), chỉ worker mới có Worker.
  static registerQueue(options: RegisterQueueOptions): DynamicModule {
    // Redis dùng ':' làm dấu phân cách khóa; tên chứa ':' sẽ làm lẫn khóa của các queue.
    if (options.name.includes(':')) throw new Error(`Queue name must not contain ':'`);
    const token = getQueueToken(options.name);
    return {
      module: QueueModule,
      providers: [
        {
          provide: token,
          inject: [QUEUE_CONNECTION, QueueRegistry, AppConfig],
          useFactory: (connection: Redis, registry: QueueRegistry, config: AppConfig) =>
            registry.trackQueue(
              new Queue(options.name, {
                connection,
                prefix: config.get('QUEUE_PREFIX'),
                // Mặc định an toàn cho mọi queue: thử lại tối đa N lần, giãn cách tăng dần theo cấp số
                // nhân (1s, 2s, 4s...) để không dồn dập vào dịch vụ đang lỗi tạm thời.
                defaultJobOptions: {
                  attempts: config.get('QUEUE_DEFAULT_ATTEMPTS'),
                  backoff: { type: 'exponential', delay: 1000 },
                  // Giữ job đã xong 24 giờ: nhờ vậy enqueue trùng `jobId` muộn vẫn bị bỏ qua (chống chạy lại).
                  // Keep finished ids for a day so a late duplicate enqueue is still ignored.
                  removeOnComplete: { age: 24 * 3600, count: 10_000 },
                  removeOnFail: { age: 7 * 24 * 3600 },
                  ...options.defaultJobOptions,
                },
              }),
            ),
        },
      ],
      exports: [token],
    };
  }
}
