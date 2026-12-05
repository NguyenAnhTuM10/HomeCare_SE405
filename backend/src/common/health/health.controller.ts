import { Controller, Get, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService, HealthIndicatorService } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import Redis from 'ioredis';
import { QUEUE_CONNECTION, type QueueConnection } from '../../infra/queue/queue.constants';
import { REDIS } from '../../infra/redis/redis.module';
import { Public } from '../http/public.decorator';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Probes used by the load balancer / orchestrator:
 *  - /health/live  : process is up (restart the container if this fails)
 *  - /health/ready : dependencies reachable (stop routing traffic here if this fails)
 */
@ApiTags('health')
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicators: HealthIndicatorService,
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(QUEUE_CONNECTION) private readonly queueRedis: QueueConnection,
  ) {}

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([() => this.database(), () => this.cache(), () => this.queue()]);
  }

  private async database() {
    const probe = this.indicators.check('database');
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return probe.up();
    } catch (err) {
      return probe.down({ message: (err as Error).message });
    }
  }

  private async cache() {
    const probe = this.indicators.check('redis');
    try {
      await this.redis.ping();
      return probe.up();
    } catch (err) {
      return probe.down({ message: (err as Error).message });
    }
  }

  // Probe readiness của hàng đợi (HC-86): PING bằng connection riêng của BullMQ. Redis queue hỏng thì
  // /health/ready trả lỗi và Nginx ngừng chuyển request tới replica này. Dùng connection BullMQ,
  // không dùng REDIS thường, để phát hiện đúng lỗi của kênh queue.
  private async queue() {
    const probe = this.indicators.check('queue');
    try {
      await this.queueRedis.ping();
      return probe.up();
    } catch (err) {
      return probe.down({ message: (err as Error).message });
    }
  }
}
