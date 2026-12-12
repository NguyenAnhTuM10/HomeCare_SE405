import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { REDIS } from '../../../infra/redis/redis.module';
import { assistantUnavailable } from '../domain/assistant-errors';
import { vietnamDay } from '../domain/system-prompt';

const DAY_KEY_TTL_SECONDS = 2 * 24 * 60 * 60;
const MINUTE_KEY_TTL_SECONDS = 120;

/** What `takeMessage` counted, so a failed turn gives back exactly that slot */
export interface MessageSlot {
  key: string;
}

/**
 * The two ceilings that keep the assistant from burning the model quota (spec section 3). Both count in Redis so
 * every API replica shares them (CLAUDE.md: replicas hold no state).
 */
@Injectable()
export class AssistantLimiter {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: AppConfig,
  ) {}

  /** One message of this customer today (Vietnam day). 429 RATE_LIMITED when the daily ceiling is used up. */
  async takeMessage(userId: string, now = new Date()): Promise<MessageSlot> {
    const slot = { key: `assistant:messages:${userId}:${vietnamDay(now)}` };
    const used = await this.increment(slot.key, DAY_KEY_TTL_SECONDS);
    if (used > this.config.get('ASSISTANT_MAX_MESSAGES_PER_DAY')) {
      await this.redis.decr(slot.key);
      throw new AppException(
        'RATE_LIMITED',
        'Bạn đã dùng hết số tin nhắn với trợ lý trong hôm nay, vui lòng quay lại vào ngày mai',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return slot;
  }

  /** A turn that ended in an error does not count against the customer */
  async refundMessage(slot: MessageSlot): Promise<void> {
    await this.redis.decr(slot.key);
  }

  /**
   * One call to the model in this minute, for the whole system. Over the ceiling the assistant is "busy" (503), not
   * the customer rate-limited: the customer did nothing wrong and the same message works a moment later.
   */
  async takeProviderCall(now = new Date()): Promise<void> {
    const key = `assistant:provider-calls:${Math.floor(now.getTime() / 60_000)}`;
    const used = await this.increment(key, MINUTE_KEY_TTL_SECONDS);
    if (used > this.config.get('ASSISTANT_MAX_PROVIDER_CALLS_PER_MINUTE')) {
      await this.redis.decr(key);
      throw assistantUnavailable();
    }
  }

  private async increment(key: string, ttlSeconds: number): Promise<number> {
    const results = await this.redis.multi().incr(key).expire(key, ttlSeconds).exec();
    return Number(results?.[0]?.[1]);
  }
}
