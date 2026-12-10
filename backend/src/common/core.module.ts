import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { QueueModule } from '../infra/queue/queue.module';
import { RedisModule } from '../infra/redis/redis.module';
import { AuditService } from './audit/audit.service';
import { AppConfig } from './config/app-config';
import { validateEnv } from './config/env.schema';
import { IdempotencyStore } from './http/idempotency';
import { LoggerModule } from './logger/logger.module';
import { MailService } from './mail/mail.service';
import { OutboxService } from './outbox/outbox.service';
import { PrismaService } from './prisma/prisma.service';

/**
 * Shared kernel used by BOTH process roles (api and worker): config, logging, database,
 * Redis, job queue connection, audit log, outbox, in-process events. Business modules never import each other's
 * internals — they depend on this kernel plus other modules' public `index.ts`.
 */
@Global()
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv }),
    LoggerModule,
    RedisModule,
    // Hàng đợi job (HC-86): nạp ở kernel nên cả api (để enqueue) lẫn worker (để xử lý) đều có;
    // WorkerHost bên trong tự bật Worker chỉ khi APP_ROLE=worker.
    QueueModule.forRoot(),
    EventEmitterModule.forRoot({ wildcard: false }),
  ],
  // IdempotencyStore nằm trong shared kernel (CoreModule) để interceptor toàn cục dùng được ở mọi module.
  providers: [AppConfig, PrismaService, AuditService, OutboxService, IdempotencyStore, MailService],
  exports: [AppConfig, PrismaService, AuditService, OutboxService, IdempotencyStore, MailService],
})
export class CoreModule {}
