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
@Global()
@Module({})
export class QueueModule {
  static forRoot(): DynamicModule {
    return {
      module: QueueModule,
      imports: [DiscoveryModule],
      providers: [
        {
          provide: QUEUE_CONNECTION,
          inject: [ConfigService],
          useFactory: (config: ConfigService<Env, true>) =>
            new Redis(config.get('REDIS_URL', { infer: true }), {
              maxRetriesPerRequest: null, // required by BullMQ blocking commands
              connectionName: `homecare-queue-${config.get('APP_ROLE', { infer: true })}`,
            }),
        },
        QueueRegistry,
        WorkerHost,
      ],
      exports: [QUEUE_CONNECTION, QueueRegistry, WorkerHost],
    };
  }

  static registerQueue(options: RegisterQueueOptions): DynamicModule {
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
                defaultJobOptions: {
                  attempts: config.get('QUEUE_DEFAULT_ATTEMPTS'),
                  backoff: { type: 'exponential', delay: 1000 },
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
