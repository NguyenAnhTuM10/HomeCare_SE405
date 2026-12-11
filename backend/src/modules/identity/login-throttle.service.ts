import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../../infra/redis/redis.module';
import { normalizeLoginIdentifier } from './identifier';
import {
  LOGIN_ACCOUNT_DELAY_MS,
  LOGIN_LOCK_SECONDS,
  LOGIN_MAX_FAILURES,
  LOGIN_MAX_FAILURES_PER_ACCOUNT,
  LOGIN_MAX_FAILURES_PER_IP,
  UNKNOWN_IP,
  redisKeys,
} from './identity.types';

export type LoginLockScope = 'identifier' | 'ip' | 'account';

export interface LoginLockState {
  locked: boolean;
  /** Which counter tripped, for metrics/logs — clients always see the same RATE_LIMITED code. */
  scope: LoginLockScope | null;
  /** Whole seconds until the lock expires (0 when not locked). */
  retryAfterSeconds: number;
  /** Delay the API waits before checking the password; set by the account-wide cap. */
  extraDelayMs: number;
}

/** What the throttle needs to know about an account to inspect/clear its counters. */
export interface LoginIdentity {
  email?: string | null;
  technicianCode?: string | null;
}

type RedisReply = [Error | null, unknown];

/**
 * Atomically drops every lock counter of the given identifiers. ARGV holds a triple per identifier
 * (pair-set key, account key, pair-key prefix).
 *
 * Reading the set of IPs and deleting their counters must be one EVAL: done as separate commands, a
 * failed login landing between SMEMBERS and DEL adds a pair the DEL does not know about, so the
 * admin is told "cleared" while that pair stays locked. Redis runs a script as a unit, so a failure
 * either lands before it (and is deleted with the rest) or after it (and legitimately locks again).
 */
const CLEAR_LOGIN_LOCKS_SCRIPT = `
local removed = 0
for i = 1, #ARGV, 3 do
  local pairsKey, accountKey, pairPrefix = ARGV[i], ARGV[i + 1], ARGV[i + 2]
  local ips = redis.call('SMEMBERS', pairsKey)
  removed = removed + redis.call('DEL', pairsKey, accountKey)
  for _, ip in ipairs(ips) do
    removed = removed + redis.call('DEL', pairPrefix .. ip)
  end
end
return removed
`;

/**
 * Temporary brute-force lock, kept in Redis so every replica sees the same state.
 *
 * Three counters, each expiring 15 minutes after its own last failure:
 *  - (identifier, IP): 5 failures lock that pair. An attacker on their own IP therefore cannot
 *    lock the real owner out — the owner's IP has its own counter and its own TTL.
 *  - IP: 20 failures lock the whole address, which caps spraying across many accounts.
 *  - Account (all IPs): 40 failures slow the next attempt down instead of locking it, so rotating
 *    IPs does not turn into a free denial of service against the owner.
 *
 * Admins can clear an account's counters ("Gỡ khóa tạm") — see clearForUser().
 */
@Injectable()
export class LoginThrottleService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async check(identifier: string, ip: string | null): Promise<LoginLockState> {
    const field = ipField(ip);
    const pairKey = redisKeys.loginFailuresPair(identifier, field);
    const ipKey = redisKeys.loginFailuresByIp(field);
    const accountKey = redisKeys.loginFailuresByAccount(identifier);

    const replies = (await this.redis
      .pipeline()
      .get(pairKey)
      .get(ipKey)
      .get(accountKey)
      .pttl(pairKey)
      .pttl(ipKey)
      .exec()) as RedisReply[] | null;

    const pairFailures = Number(replies?.[0]?.[1] ?? 0);
    const ipFailures = Number(replies?.[1]?.[1] ?? 0);
    const accountFailures = Number(replies?.[2]?.[1] ?? 0);

    const scope: LoginLockScope | null =
      pairFailures >= LOGIN_MAX_FAILURES
        ? 'identifier'
        : ipFailures >= LOGIN_MAX_FAILURES_PER_IP
          ? 'ip'
          : null;
    const extraDelayMs =
      accountFailures >= LOGIN_MAX_FAILURES_PER_ACCOUNT ? LOGIN_ACCOUNT_DELAY_MS : 0;
    if (!scope && extraDelayMs > 0) {
      const admitted = await this.redis.set(
        redisKeys.loginAccountSlot(identifier),
        '1',
        'PX',
        extraDelayMs,
        'NX',
      );
      if (!admitted)
        return { locked: true, scope: 'account', retryAfterSeconds: 1, extraDelayMs: 0 };
    }
    if (!scope) return { locked: false, scope: null, retryAfterSeconds: 0, extraDelayMs };

    const ttl = Math.max(Number(replies?.[3]?.[1] ?? 0), Number(replies?.[4]?.[1] ?? 0));
    return {
      locked: true,
      scope,
      retryAfterSeconds: ttl > 0 ? Math.ceil(ttl / 1000) : LOGIN_LOCK_SECONDS,
      extraDelayMs,
    };
  }

  /**
   * Counts a failed attempt. Always touches the pair counter, even for identifiers that do not
   * exist: otherwise the 429 arriving after 5 tries would reveal which accounts are real.
   */
  async recordFailure(identifier: string, ip: string | null): Promise<void> {
    const field = ipField(ip);
    const pairKey = redisKeys.loginFailuresPair(identifier, field);
    const pairsKey = redisKeys.loginFailurePairsOf(identifier);
    const ipKey = redisKeys.loginFailuresByIp(field);
    const accountKey = redisKeys.loginFailuresByAccount(identifier);
    await this.redis
      .multi()
      .incr(pairKey)
      .expire(pairKey, LOGIN_LOCK_SECONDS)
      .sadd(pairsKey, field)
      .expire(pairsKey, LOGIN_LOCK_SECONDS)
      .incr(ipKey)
      .expire(ipKey, LOGIN_LOCK_SECONDS)
      .incr(accountKey)
      .expire(accountKey, LOGIN_LOCK_SECONDS)
      .exec();
  }

  /** A successful sign-in forgives this device and the account-wide counter of that account. */
  async clearPair(identifier: string, ip: string | null): Promise<void> {
    const field = ipField(ip);
    await this.redis
      .multi()
      .del(redisKeys.loginFailuresPair(identifier, field))
      .srem(redisKeys.loginFailurePairsOf(identifier), field)
      .del(redisKeys.loginFailuresByAccount(identifier))
      .exec();
  }

  /**
   * Drops every (identifier, IP) counter of an account — the admin "Gỡ khóa tạm" action.
   * Per-IP counters are deliberately untouched: they belong to the source address, not the victim.
   */
  async clearForUser(user: LoginIdentity): Promise<boolean> {
    const identifiers = this.identifiersFor(user);
    if (identifiers.length === 0) return false;

    // One EVAL for all identifiers: no failed login can slip between the read and the delete.
    const args = identifiers.flatMap((identifier) => [
      redisKeys.loginFailurePairsOf(identifier),
      redisKeys.loginFailuresByAccount(identifier),
      redisKeys.loginFailurePairPrefix(identifier),
    ]);
    const removed = await this.redis.eval(CLEAR_LOGIN_LOCKS_SCRIPT, 0, ...args);
    return Number(removed) > 0;
  }

  /** True when any pair of this account has reached the failure limit (shown in the admin console). */
  async isLockedForUser(user: LoginIdentity): Promise<boolean> {
    for (const identifier of this.identifiersFor(user)) {
      const ips = await this.redis.smembers(redisKeys.loginFailurePairsOf(identifier));
      if (ips.length === 0) continue;
      const failures = await this.redis.mget(
        ...ips.map((ip) => redisKeys.loginFailuresPair(identifier, ip)),
      );
      if (failures.some((value) => Number(value ?? 0) >= LOGIN_MAX_FAILURES)) return true;
    }
    return false;
  }

  private identifiersFor(user: LoginIdentity): string[] {
    return [user.email, user.technicianCode]
      .filter((value): value is string => Boolean(value))
      .map((value) => normalizeLoginIdentifier(value));
  }
}

/** Redis key segment for a client address. */
function ipField(ip: string | null): string {
  return ip && ip.length > 0 ? ip : UNKNOWN_IP;
}
