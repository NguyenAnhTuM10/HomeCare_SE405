import type { INestApplicationContext } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import Redis, { RedisOptions } from 'ioredis';
import { MAX_SOCKET_PACKET_BYTES, RedisIoAdapter } from './redis-io.adapter';

/** Real ioredis clients pointed at a port nothing listens on: a Redis outage. */
describe('RedisIoAdapter while Redis is unreachable', () => {
  const clients: Redis[] = [];
  let adapter: RedisIoAdapter;
  let warned: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const shared = {
      duplicate: (overrides: RedisOptions = {}) => {
        const client = new Redis({
          host: '127.0.0.1',
          port: 1,
          maxRetriesPerRequest: 0,
          ...overrides,
        });
        clients.push(client);
        return client;
      },
    };
    adapter = new RedisIoAdapter({ get: () => shared } as unknown as INestApplicationContext);
  });

  afterEach(async () => {
    clients.splice(0).forEach((client) => client.disconnect());
    // Let rejections from the closed connections be logged while the logger is still muted
    await new Promise((resolve) => setTimeout(resolve, 100));
    jest.restoreAllMocks();
  });

  it('logs a failed publish instead of leaving an unhandled rejection', async () => {
    const [pub] = clients;

    await expect(pub!.publish('channel', 'message')).resolves.toBeUndefined();
    expect(warned).toHaveBeenCalledWith(expect.stringContaining('publish failed'));
  });

  it('shuts down even with a subscribe command still waiting for Redis', async () => {
    const [, sub] = clients;
    void sub!.psubscribe('pattern*');

    await expect(adapter.dispose()).resolves.toBeUndefined();
  });

  it('caps the size of packets clients may send', () => {
    const server = { adapter: jest.fn(), use: jest.fn() };
    const create = jest
      .spyOn(IoAdapter.prototype, 'createIOServer')
      .mockReturnValue(server as never);

    adapter.createIOServer(0, {});

    expect(create).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ maxHttpBufferSize: MAX_SOCKET_PACKET_BYTES }),
    );
  });
});
