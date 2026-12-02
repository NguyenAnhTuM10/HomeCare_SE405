import type Redis from 'ioredis';
import { LoginThrottleService } from './login-throttle.service';
import { LOGIN_LOCK_SECONDS } from './identity.types';
import { redisKeys } from './identity.types';

type Reply = [Error | null, unknown];
type Command = [string, string];

interface FakePipeline {
  hget(key: string, field: string): FakePipeline;
  get(key: string): FakePipeline;
  pttl(key: string): FakePipeline;
  hgetall(key: string): FakePipeline;
  exec(): Promise<Reply[]>;
}

interface FakeMulti {
  hincrby(key: string, field: string, by: number): FakeMulti;
  incr(key: string): FakeMulti;
  expire(key: string, seconds: number): FakeMulti;
  exec(): Promise<Reply[]>;
}

/** Minimal in-memory stand-in for the Redis commands the throttle uses. */
class FakeRedis {
  readonly hashes = new Map<string, Map<string, string>>();
  readonly counters = new Map<string, number>();
  readonly ttls = new Map<string, number>();

  /** Read-only pipeline; supports both the chained and the command-array call styles. */
  pipeline(commands: Command[] = []): FakePipeline {
    const ops: Array<() => unknown> = [];
    const { hashes, counters, ttls } = this;
    const api: FakePipeline = {
      hget(key: string, field: string) {
        ops.push(() => hashes.get(key)?.get(field) ?? null);
        return api;
      },
      get(key: string) {
        ops.push(() => counters.get(key)?.toString() ?? null);
        return api;
      },
      pttl(key: string) {
        ops.push(() => ttls.get(key) ?? -2);
        return api;
      },
      hgetall(key: string) {
        ops.push(() => Object.fromEntries(hashes.get(key) ?? []));
        return api;
      },
      exec: async (): Promise<Reply[]> => ops.map((op) => [null, op()]),
    };
    for (const [command, key] of commands) {
      if (command === 'hgetall') api.hgetall(key);
      else throw new Error(`FakeRedis pipeline: unsupported command ${command}`);
    }
    return api;
  }

  /** Write pipeline (the fake only needs the commands recordFailure() uses). */
  multi(): FakeMulti {
    const ops: Array<() => unknown> = [];
    const { hashes, counters, ttls } = this;
    const api: FakeMulti = {
      hincrby(key: string, field: string, by: number) {
        ops.push(() => {
          const hash = hashes.get(key) ?? new Map<string, string>();
          hashes.set(key, hash);
          const next = Number(hash.get(field) ?? 0) + by;
          hash.set(field, String(next));
          return next;
        });
        return api;
      },
      incr(key: string) {
        ops.push(() => {
          const next = (counters.get(key) ?? 0) + 1;
          counters.set(key, next);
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
      exec: async (): Promise<Reply[]> => ops.map((op) => [null, op()]),
    };
    return api;
  }

  async hdel(key: string, field: string): Promise<number> {
    return this.hashes.get(key)?.delete(field) ? 1 : 0;
  }

  async del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      if (this.hashes.delete(key)) removed += 1;
    }
    return removed;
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

  it('forgives only the device that signed in successfully', async () => {
    await failTimes('khang@example.com', '203.0.113.9', 3);
    await throttle.clearPair('khang@example.com', '203.0.113.9');

    expect(
      redis.hashes.get(redisKeys.loginFailuresByIdentifier('khang@example.com'))?.size ?? 0,
    ).toBe(0);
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
});
