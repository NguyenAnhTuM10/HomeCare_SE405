import { Global, Inject, Injectable, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { Env } from '../../common/config/env.schema';
import { JsonCache } from './json-cache';
import { RankedFeed } from './ranked-feed';
import { REDIS } from './redis.token';

export { REDIS };

@Injectable()
class RedisLifecycle implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new Redis(config.get('REDIS_URL', { infer: true }), {
          maxRetriesPerRequest: 2,
          enableReadyCheck: true,
          connectionName: `homecare-${config.get('APP_ROLE', { infer: true })}`,
        }),
    },
    RedisLifecycle,
    JsonCache,
    RankedFeed,
  ],
  exports: [REDIS, JsonCache, RankedFeed],
})
export class RedisModule {}
