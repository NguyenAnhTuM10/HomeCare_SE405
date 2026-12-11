import type Redis from 'ioredis';
import { LoginThrottleService } from './login-throttle.service';
import {
  LOGIN_ACCOUNT_DELAY_MS,
  LOGIN_LOCK_SECONDS,
  LOGIN_MAX_FAILURES_PER_ACCOUNT,
  redisKeys,
} from './identity.types';

type Reply = [Error | null, unknown];

interface FakePipeline {
  get(key: string): FakePipeline;
  pttl(key: string): FakePipeline;
  exec(): Promise<Reply[]>;
}

interface FakeMulti {
  incr(key: string): FakeMulti;
  expire(key: string, seconds: number): FakeMulti;
  sadd(key: string, member: string): FakeMulti;
  srem(key: string, member: string): FakeMulti;
  del(key: string): FakeMulti;
  exec(): Promise<Reply[]>;
}

/** Minimal in-memory stand-in for the Redis commands the throttle uses. */
class FakeRedis {
  readonly strings = new Map<string, number>();
  readonly sets = new Map<string, Set<string>>();
  readonly ttls = new Map<string, number>();
  /** Runs once at the next READ (SMEMBERS or EVAL), to model a concurrent failed login. */
  interleave?: () => Promise<void>;

  private async runInterleaved(): Promise<void> {
    const hook = this.interleave;
    this.interleave = undefined;
    if (hook) await hook();
  }

  private deleteKey(key: string): number {
    const string = this.strings.delete(key) ? 1 : 0;
    const set = this.sets.delete(key) ? 1 : 0;
    return string + set;
  }

  async set(key: string, value: string): Promise<string | null> {
    if (this.strings.has(key)) return null;
    this.strings.set(key, Number(value));
    return 'OK';
  }

  pipeline(): FakePipeline {
    const ops: Array<() => unknown> = [];
    const { strings, ttls } = this;
    const api: FakePipeline = {
      get(key: string) {
        ops.push(() => strings.get(key)?.toString() ?? null);
        return api;
      },
      pttl(key: string) {
        ops.push(() => ttls.get(key) ?? -2);
        return api;
      },
      exec: async (): Promise<Reply[]> => ops.map((op) => [null, op()]),
    };
    return api;
  }

  /** Write pipeline (the fake only needs the commands recordFailure()/clearPair() use). */
  multi(): FakeMulti {
    const ops: Array<() => unknown> = [];
    const { strings, sets, ttls } = this;
    const api: FakeMulti = {
      incr(key: string) {
        ops.push(() => {
          const next = (strings.get(key) ?? 0) + 1;
          strings.set(key, next);
          return next;
        });
        return api;
      },
      expire(key: string, seconds: number) {
        ops.push(() => {
          ttls.set(key, seconds * 1000);
          return 1;
        });
        return api;
      },
      sadd(key: string, member: string) {
        ops.push(() => {
          const set = sets.get(key) ?? new Set<string>();
          sets.set(key, set);
          return set.add(member) ? 1 : 0;
        });
        return api;
      },
      srem(key: string, member: string) {
        ops.push(() => (sets.get(key)?.delete(member) ? 1 : 0));
        return api;
      },
      del(key: string) {
        ops.push(() => {
          strings.delete(key);
          return 1;
        });
        return api;
      },
      exec: async (): Promise<Reply[]> => ops.map((op) => [null, op()]),
    };
    return api;
  }

  async del(...keys: string[]): Promise<number> {
    return keys.reduce((removed, key) => removed + this.deleteKey(key), 0);
  }

  /**
   * The admin clear's Lua script: read the IP set, then delete the set, the account counter and
   * every pair counter. Executes as one unit (no awaits between the read and the deletes).
   */
  async eval(_script: string, _numKeys: number, ...args: Array<string | number>): Promise<number> {
    await this.runInterleaved();
    let removed = 0;
    for (let i = 0; i < args.length; i += 3) {
      const pairsKey = String(args[i]);
      const accountKey = String(args[i + 1]);
      const pairPrefix = String(args[i + 2]);
      const ips = [...(this.sets.get(pairsKey) ?? [])];
      removed += this.deleteKey(pairsKey) + this.deleteKey(accountKey);
      for (const ip of ips) removed += this.deleteKey(pairPrefix + ip);
    }
    return removed;
  }

  async smembers(key: string): Promise<string[]> {
    const members = [...(this.sets.get(key) ?? [])];
    // A read-then-delete clear would miss a pair added after this snapshot.
    await this.runInterleaved();
    return members;
  }

  async mget(...keys: string[]): Promise<Array<string | null>> {
    return keys.map((key) => this.strings.get(key)?.toString() ?? null);
  }
}

describe('LoginThrottleService', () => {
  let redis: FakeRedis;
  let throttle: LoginThrottleService;

  beforeEach(() => {
    redis = new FakeRedis();
    throttle = new LoginThrottleService(redis as unknown as Redis);
  });

  const failTimes = async (identifier: string, ip: string, times: number) => {
    for (let i = 0; i < times; i += 1) await throttle.recordFailure(identifier, ip);
  };

  it('keeps an identifier usable from another IP after an attacker fails 5 times', async () => {
    await failTimes('khang@example.com', '203.0.113.9', 5);

    await expect(throttle.check('khang@example.com', '203.0.113.9')).resolves.toMatchObject({
      locked: true,
      scope: 'identifier',
    });
    // The owner's own address has its own counter: the attack cannot lock them out.
    await expect(throttle.check('khang@example.com', '198.51.100.7')).resolves.toMatchObject({
      locked: false,
      scope: null,
    });
  });

  it('stays unlocked after 4 failures and reports the remaining lock time', async () => {
    await failTimes('khang@example.com', '203.0.113.9', 4);
    await expect(throttle.check('khang@example.com', '203.0.113.9')).resolves.toMatchObject({
      locked: false,
    });

    await failTimes('khang@example.com', '203.0.113.9', 1);
    const state = await throttle.check('khang@example.com', '203.0.113.9');
    expect(state).toMatchObject({ locked: true, scope: 'identifier' });
    expect(state.retryAfterSeconds).toBe(LOGIN_LOCK_SECONDS);
  });

  it('locks an IP that sprays many different accounts', async () => {
    for (let i = 0; i < 20; i += 1) {
      await throttle.recordFailure(`spray-${i}@example.com`, '203.0.113.9');
    }
    await expect(throttle.check('victim@example.com', '203.0.113.9')).resolves.toMatchObject({
      locked: true,
      scope: 'ip',
    });
  });

  // A distributed attacker has a fresh (account, IP) pair per request; the account-wide cap slows
  // that down without ever answering 429 to the real owner.
  it('slows an account after the all-IPs cap instead of locking it out', async () => {
    for (let i = 0; i < LOGIN_MAX_FAILURES_PER_ACCOUNT; i += 1) {
      await throttle.recordFailure('khang@example.com', `198.51.100.${i}`);
    }

    await expect(throttle.check('khang@example.com', '192.0.2.77')).resolves.toMatchObject({
      locked: false,
      scope: null,
      extraDelayMs: LOGIN_ACCOUNT_DELAY_MS,
    });
    await expect(throttle.check('khang@example.com', '192.0.2.78')).resolves.toMatchObject({
      locked: true,
      scope: 'account',
    });
    // Other accounts are unaffected by this account's counter.
    await expect(throttle.check('linh@example.com', '192.0.2.77')).resolves.toMatchObject({
      locked: false,
      extraDelayMs: 0,
    });
  });

  it('does not refresh another IP pair when one pair keeps failing', async () => {
    await failTimes('khang@example.com', '203.0.113.9', 1);
    await failTimes('khang@example.com', '198.51.100.7', 1);
    const otherPair = redisKeys.loginFailuresPair('khang@example.com', '198.51.100.7');
    redis.ttls.set(otherPair, 60_000);

    await failTimes('khang@example.com', '203.0.113.9', 1);

    expect(redis.ttls.get(otherPair)).toBe(60_000);
    expect(redis.ttls.get(redisKeys.loginFailuresPair('khang@example.com', '203.0.113.9'))).toBe(
      LOGIN_LOCK_SECONDS * 1000,
    );
  });

  it('forgives only the device that signed in successfully', async () => {
    await failTimes('khang@example.com', '203.0.113.9', 3);
    await failTimes('khang@example.com', '198.51.100.7', 3);
    await throttle.clearPair('khang@example.com', '203.0.113.9');

    expect(
      redis.strings.get(redisKeys.loginFailuresPair('khang@example.com', '203.0.113.9')),
    ).toBeUndefined();
    // The other device's counter is untouched, and so is the account-wide counter unless it was reset.
    expect(
      redis.strings.get(redisKeys.loginFailuresPair('khang@example.com', '198.51.100.7')),
    ).toBe(3);
  });

  it('clears every counter of an account when an admin removes the lock', async () => {
    await failTimes('khang@example.com', '203.0.113.9', 5);
    await failTimes('TECH-088', '198.51.100.7', 5);
    const technician = { email: 'khang@example.com', technicianCode: 'TECH-088' };

    await expect(throttle.isLockedForUser(technician)).resolves.toBe(true);
    await expect(throttle.clearForUser(technician)).resolves.toBe(true);
    await expect(throttle.isLockedForUser(technician)).resolves.toBe(false);
    // The email is lower-cased and the technician code upper-cased, matching login normalisation.
    await expect(throttle.check('khang@example.com', '203.0.113.9')).resolves.toMatchObject({
      locked: false,
    });
    await expect(throttle.check('TECH-088', '198.51.100.7')).resolves.toMatchObject({
      locked: false,
    });
  });

  it('reports nothing to clear when the account was never locked', async () => {
    await expect(throttle.clearForUser({ email: 'khang@example.com' })).resolves.toBe(false);
    await expect(throttle.isLockedForUser({})).resolves.toBe(false);
  });

  it('lifts the lock atomically when a failed login arrives during the clear', async () => {
    await failTimes('khang@example.com', '203.0.113.9', 5);
    const lateIp = '198.51.100.7';
    // A wrong password from another address lands while the admin's clear is in flight.
    redis.interleave = () => throttle.recordFailure('khang@example.com', lateIp);

    await expect(throttle.clearForUser({ email: 'khang@example.com' })).resolves.toBe(true);

    // The late pair must not survive as a hidden lock: the read and the delete are one EVAL.
    await expect(throttle.check('khang@example.com', lateIp)).resolves.toMatchObject({
      locked: false,
    });
    await expect(throttle.check('khang@example.com', '203.0.113.9')).resolves.toMatchObject({
      locked: false,
    });
  });
});
