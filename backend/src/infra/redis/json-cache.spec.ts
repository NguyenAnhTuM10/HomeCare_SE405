/** Bộ nhớ đệm: chỉ hỏi nguồn phần còn thiếu, và Redis hỏng thì vẫn trả đúng dữ liệu. */
import type Redis from 'ioredis';
import { JsonCache } from './json-cache';

const space = { name: 'thu:v1', ttlSeconds: 60 };

function setup(broken = false) {
  const store = new Map<string, string>();
  const fail = () => Promise.reject(new Error('mất Redis'));
  const redis = {
    mget: jest.fn((keys: string[]) =>
      broken ? fail() : Promise.resolve(keys.map((key) => store.get(key) ?? null)),
    ),
    del: jest.fn((keys: string[]) =>
      broken ? fail() : Promise.resolve(keys.forEach((key) => store.delete(key))),
    ),
    pipeline: () => {
      const writes: [string, string][] = [];
      return {
        set: (key: string, value: string) => writes.push([key, value]),
        exec: () => (broken ? fail() : Promise.resolve(writes.forEach((w) => store.set(...w)))),
      };
    },
  };
  const cache = new JsonCache(redis as unknown as Redis);
  Object.assign(cache, { logger: { warn: jest.fn() } });
  const load = jest.fn((ids: string[]) => Promise.resolve(new Map(ids.map((id) => [id, { id }]))));
  return { cache, load };
}

describe('JsonCache', () => {
  it('lần sau chỉ hỏi nguồn các id còn thiếu', async () => {
    const { cache, load } = setup();
    await cache.many(space, ['a', 'b', 'a'], load);
    const result = await cache.many(space, ['b', 'c'], load);
    expect(load.mock.calls).toEqual([[['a', 'b']], [['c']]]);
    expect([...result.keys()].sort()).toEqual(['b', 'c']);
  });

  it('quên một id thì lần sau hỏi lại nguồn', async () => {
    const { cache, load } = setup();
    await cache.many(space, ['a'], load);
    await cache.forget(space, ['a']);
    await cache.many(space, ['a'], load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('Redis hỏng thì vẫn trả dữ liệu từ nguồn và không ném lỗi', async () => {
    const { cache, load } = setup(true);
    expect(await cache.many(space, ['a'], load)).toEqual(new Map([['a', { id: 'a' }]]));
    await expect(cache.forget(space, ['a'])).resolves.toBeUndefined();
  });
});
