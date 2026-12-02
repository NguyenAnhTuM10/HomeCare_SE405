import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../../infra/redis/redis.module';
import { normalizeLoginIdentifier } from './identifier';
import {
  LOGIN_LOCK_SECONDS,
  LOGIN_MAX_FAILURES,
  LOGIN_MAX_FAILURES_PER_IP,
  UNKNOWN_IP,
  redisKeys,
} from './identity.types';

export type LoginLockScope = 'identifier' | 'ip';

export interface LoginLockState {
  locked: boolean;
  /** Which counter tripped, for metrics/logs — clients always see the same RATE_LIMITED code. */
  scope: LoginLockScope | null;
  /** Whole seconds until the lock expires (0 when not locked). */
  retryAfterSeconds: number;
}

/** What the throttle needs to know about an account to inspect/clear its counters. */
export interface LoginIdentity {
  email?: string | null;
  technicianCode?: string | null;
}

type RedisReply = [Error | null, unknown];

/**
 * Temporary brute-force lock, kept in Redis so every replica sees the same state.
 *
 * Two counters, both expiring 15 minutes after the last failure:
 *  - (identifier, IP): 5 failures lock that pair. An attacker on their own IP therefore cannot
 *    lock the real owner out — the owner's IP has its own counter.
 *  - IP: 20 failures lock the whole address, which caps spraying across many accounts.
 *
 * Admins can clear an account's counters ("Gỡ khóa tạm") — see clearForUser().
 */
@Injectable()
export class LoginThrottleService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async check(identifier: string, ip: string | null): Promise<LoginLockState> {
    const field = ipField(ip);
    const idKey = redisKeys.loginFailuresByIdentifier(identifier);
    const ipKey = redisKeys.loginFailuresByIp(field);

    const replies = (await this.redis
      .pipeline()
      .hget(idKey, field)
      .get(ipKey)
      .pttl(idKey)
      .pttl(ipKey)
      .exec()) as RedisReply[] | null;

    const pairFailures = Number(replies?.[0]?.[1] ?? 0);
    const ipFailures = Number(replies?.[1]?.[1] ?? 0);

    const scope: LoginLockScope | null =
      pairFailures >= LOGIN_MAX_FAILURES
        ? 'identifier'
        : ipFailures >= LOGIN_MAX_FAILURES_PER_IP
          ? 'ip'
          : null;
    if (!scope) return { locked: false, scope: null, retryAfterSeconds: 0 };

    const ttl = Math.max(Number(replies?.[2]?.[1] ?? 0), Number(replies?.[3]?.[1] ?? 0));
    return {
      locked: true,
      scope,
      retryAfterSeconds: ttl > 0 ? Math.ceil(ttl / 1000) : LOGIN_LOCK_SECONDS,
    };
  }

  /**
   * Counts a failed attempt. Always touches the identifier counter, even for identifiers that do
   * not exist: otherwise the 429 arriving after 5 tries would reveal which accounts are real.
   */
  async recordFailure(identifier: string, ip: string | null): Promise<void> {
    const field = ipField(ip);
    const idKey = redisKeys.loginFailuresByIdentifier(identifier);
    const ipKey = redisKeys.loginFailuresByIp(field);
    await this.redis
      .multi()
      .hincrby(idKey, field, 1)
      .expire(idKey, LOGIN_LOCK_SECONDS)
      .incr(ipKey)
      .expire(ipKey, LOGIN_LOCK_SECONDS)
      .exec();
  }

  /** A successful sign-in forgives this device, but leaves other IPs' counters alone. */
  async clearPair(identifier: string, ip: string | null): Promise<void> {
    await this.redis.hdel(redisKeys.loginFailuresByIdentifier(identifier), ipField(ip));
  }

  /**
   * Drops every (identifier, IP) counter of an account — the admin "Gỡ khóa tạm" action.
   * Per-IP counters are deliberately untouched: they belong to the source address, not the victim.
   */
  async clearForUser(user: LoginIdentity): Promise<boolean> {
    const keys = this.keysFor(user);
    if (keys.length === 0) return false;
    const removed = await this.redis.del(...keys);
    return removed > 0;
  }

  /** True when any pair of this account has reached the failure limit (shown in the admin console). */
  async isLockedForUser(user: LoginIdentity): Promise<boolean> {
    const keys = this.keysFor(user);
    if (keys.length === 0) return false;
    const replies = (await this.redis
      .pipeline(keys.map((key) => ['hgetall', key] as [string, string]))
      .exec()) as RedisReply[] | null;
    return (replies ?? []).some(([, hash]) =>
      Object.values((hash ?? {}) as Record<string, string>).some(
        (value) => Number(value) >= LOGIN_MAX_FAILURES,
      ),
    );
  }

  private keysFor(user: LoginIdentity): string[] {
    return [user.email, user.technicianCode]
      .filter((value): value is string => Boolean(value))
      .map((value) => redisKeys.loginFailuresByIdentifier(normalizeLoginIdentifier(value)));
  }
}

/** Redis hash field / key segment for a client address. */
function ipField(ip: string | null): string {
  return ip && ip.length > 0 ? ip : UNKNOWN_IP;
}
