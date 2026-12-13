import type Redis from 'ioredis';
import type { AppConfig } from '../../../common/config/app-config';
import { AssistantLimiter } from './assistant-limiter.service';

/** The few Redis commands the limiter uses, over a plain map */
class FakeRedis {
  readonly counts = new Map<string, number>();
  readonly ttls = new Map<string, number>();

  multi() {
    const queued: Array<[string, number | null]> = [];
    const chain = {
      incr: (key: string) => {
        queued.push([key, null]);
        return chain;
      },
      expire: (key: string, seconds: number) => {
        queued[queued.length - 1][1] = seconds;
        return chain;
      },
      exec: () => {
        const results = queued.map(([key, ttl]) => {
          const next = (this.counts.get(key) ?? 0) + 1;
          this.counts.set(key, next);
          this.ttls.set(key, ttl ?? 0);
          return [null, next];
        });
        return Promise.resolve(results);
      },
    };
    return chain;
  }

  decr(key: string) {
    const next = (this.counts.get(key) ?? 0) - 1;
    this.counts.set(key, next);
    return Promise.resolve(next);
  }
}

const limiterWith = (perDay: number, perMinute: number) => {
  const redis = new FakeRedis();
  const config = {
    get: (name: string) =>
      ({
        ASSISTANT_MAX_MESSAGES_PER_DAY: perDay,
        ASSISTANT_MAX_PROVIDER_CALLS_PER_MINUTE: perMinute,
      })[name],
  } as unknown as AppConfig;
  return { redis, limiter: new AssistantLimiter(redis as unknown as Redis, config) };
};

describe('AssistantLimiter messages per day', () => {
  const noon = new Date('2026-12-11T05:00:00Z');

  it('allows the daily ceiling, then answers 429 RATE_LIMITED without counting the refused message', async () => {
    const { redis, limiter } = limiterWith(2, 10);
    await limiter.takeMessage('u1', noon);
    await limiter.takeMessage('u1', noon);

    await expect(limiter.takeMessage('u1', noon)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      status: 429,
    });
    expect([...redis.counts.values()]).toEqual([2]);
  });

  it('counts each customer on their own', async () => {
    const { limiter } = limiterWith(1, 10);
    await limiter.takeMessage('u1', noon);
    await expect(limiter.takeMessage('u2', noon)).resolves.toBeDefined();
  });

  it('gives a slot back when the turn failed', async () => {
    const { limiter } = limiterWith(1, 10);
    const slot = await limiter.takeMessage('u1', noon);
    await limiter.refundMessage(slot);
    await expect(limiter.takeMessage('u1', noon)).resolves.toBeDefined();
  });

  it('starts a new allowance at midnight Vietnam time (17:00 UTC)', async () => {
    const { limiter } = limiterWith(1, 10);
    await limiter.takeMessage('u1', new Date('2026-12-11T16:59:00Z'));
    await expect(
      limiter.takeMessage('u1', new Date('2026-12-11T17:00:00Z')),
    ).resolves.toBeDefined();
    await expect(limiter.takeMessage('u1', new Date('2026-12-11T17:01:00Z'))).rejects.toMatchObject(
      {
        code: 'RATE_LIMITED',
      },
    );
  });

  it('expires the counter after two days so old days do not pile up', async () => {
    const { redis, limiter } = limiterWith(1, 10);
    await limiter.takeMessage('u1', noon);
    expect([...redis.ttls.values()]).toEqual([2 * 24 * 60 * 60]);
  });
});

describe('AssistantLimiter model calls per minute', () => {
  it('answers 503 ASSISTANT_UNAVAILABLE over the ceiling and allows calls again in the next minute', async () => {
    const { redis, limiter } = limiterWith(30, 2);
    const now = new Date('2026-12-11T05:00:10Z');
    await limiter.takeProviderCall(now);
    await limiter.takeProviderCall(now);

    await expect(limiter.takeProviderCall(now)).rejects.toMatchObject({
      code: 'ASSISTANT_UNAVAILABLE',
      status: 503,
    });
    expect([...redis.counts.values()]).toEqual([2]);

    await expect(
      limiter.takeProviderCall(new Date('2026-12-11T05:01:00Z')),
    ).resolves.toBeUndefined();
  });
});
