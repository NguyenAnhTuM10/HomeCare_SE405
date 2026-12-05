import { WatchLimiter } from './watch-limiter';

describe('WatchLimiter', () => {
  let now: number;
  let limiter: WatchLimiter;

  beforeEach(() => {
    now = 1_000_000;
    limiter = new WatchLimiter(() => now);
  });

  it('refuses a sixth call while five are in flight, and accepts it once one finishes', () => {
    const socket = {};
    const slots = Array.from({ length: 5 }, () => limiter.take(socket));

    expect(slots.every(Boolean)).toBe(true);
    expect(limiter.take(socket)).toBeNull();

    slots[0]!();
    expect(limiter.take(socket)).not.toBeNull();
  });

  it('refuses the 21st call inside 10 seconds even when every call has finished', () => {
    const socket = {};
    for (let i = 0; i < 20; i++) limiter.take(socket)!();

    expect(limiter.take(socket)).toBeNull();
  });

  it('starts a new window after 10 seconds', () => {
    const socket = {};
    for (let i = 0; i < 20; i++) limiter.take(socket)!();

    now += 9_999;
    expect(limiter.take(socket)).toBeNull();
    now += 1;
    expect(limiter.take(socket)).not.toBeNull();
  });

  it('keeps a separate budget for each socket', () => {
    const busy = {};
    for (let i = 0; i < 5; i++) limiter.take(busy);

    expect(limiter.take(busy)).toBeNull();
    expect(limiter.take({})).not.toBeNull();
  });
});
