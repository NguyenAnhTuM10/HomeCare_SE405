import { Logger } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { connectionLimit } from './connection-limit';
import type { RealtimeSocket } from './realtime.types';

const socket = { data: { user: { id: 'user-1' } } } as unknown as RealtimeSocket;

function setup(fetchSockets: jest.Mock) {
  const inRoom = jest.fn().mockReturnValue({ fetchSockets });
  const namespace = { in: inRoom } as unknown as Pick<Namespace, 'in'>;
  return { inRoom, check: (max: number) => connectionLimit(namespace, max, new Logger('test')) };
}

describe('connectionLimit', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('lets the socket in while the user is under the cap', async () => {
    const { inRoom, check } = setup(jest.fn().mockResolvedValue([{}, {}]));
    const next = jest.fn();

    await check(3)(socket, next);

    expect(inRoom).toHaveBeenCalledWith('user:user-1');
    expect(next).toHaveBeenCalledWith();
  });

  it('refuses with RATE_LIMITED once the user holds as many sockets as the cap', async () => {
    const { check } = setup(jest.fn().mockResolvedValue([{}, {}, {}]));
    const next = jest.fn();

    await check(3)(socket, next);

    expect(next.mock.calls[0][0].data).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('refuses with INTERNAL, without details, when the count cannot be read', async () => {
    const { check } = setup(jest.fn().mockRejectedValue(new Error('redis is down')));
    const next = jest.fn();

    await check(3)(socket, next);

    const { data } = next.mock.calls[0][0];
    expect(data.code).toBe('INTERNAL');
    expect(data.message).not.toContain('redis is down');
  });
});
