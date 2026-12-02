import { Logger } from '@nestjs/common';
import { AppException } from '../../common/http/app.exception';
import { handshakeAuth } from './handshake-auth';
import type { RealtimeSocket } from './realtime.types';

function fakeSocket(token?: string, conn = { close: jest.fn() }): RealtimeSocket {
  return { handshake: { auth: { token } }, data: {}, conn } as unknown as RealtimeSocket;
}

describe('handshakeAuth', () => {
  const logger = new Logger('test');
  let logged: jest.SpyInstance;

  beforeEach(() => {
    logged = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
  });

  it('takes the user and the token expiry from the verified token', async () => {
    const verifyAccessToken = jest
      .fn()
      .mockResolvedValue({ sub: 'user-1', role: 'TECHNICIAN', sid: 'session-1', exp: 1_800_000 });
    const socket = fakeSocket('good-token');
    const next = jest.fn();

    await handshakeAuth({ verifyAccessToken }, logger)(socket, next);

    expect(verifyAccessToken).toHaveBeenCalledWith('good-token');
    expect(socket.data.user).toEqual({ id: 'user-1', role: 'TECHNICIAN', sessionId: 'session-1' });
    expect(socket.data.tokenExpiresAt).toBe(1_800_000_000);
    expect(next).toHaveBeenCalledWith();
  });

  it('turns an AppException into connect_error data', async () => {
    const verifyAccessToken = jest.fn().mockRejectedValue(AppException.unauthenticated());
    const socket = fakeSocket();
    const next = jest.fn();

    await handshakeAuth({ verifyAccessToken }, logger)(socket, next);

    expect(next.mock.calls[0][0].data.code).toBe('UNAUTHENTICATED');
    expect(socket.data.user).toBeUndefined();
  });

  it('closes a connection that sends CONNECT again while the first is being checked', async () => {
    let finish: (claims: unknown) => void = () => undefined;
    const verifyAccessToken = jest.fn().mockReturnValue(new Promise((r) => (finish = r)));
    const auth = handshakeAuth({ verifyAccessToken }, logger);
    const conn = { close: jest.fn() };
    const repeatedNext = jest.fn();

    const first = auth(fakeSocket('token', conn), jest.fn());
    await auth(fakeSocket('token', conn), repeatedNext);

    expect(conn.close).toHaveBeenCalledTimes(1);
    expect(repeatedNext).toHaveBeenCalledWith(expect.any(Error));
    expect(verifyAccessToken).toHaveBeenCalledTimes(1);
    finish({ sub: 'user-1', role: 'CUSTOMER', sid: 'session-1', exp: 1_800_000 });
    await first;
  });

  it('allows the same connection to try again after a refusal', async () => {
    const verifyAccessToken = jest.fn().mockRejectedValue(AppException.unauthenticated());
    const auth = handshakeAuth({ verifyAccessToken }, logger);
    const conn = { close: jest.fn() };

    await auth(fakeSocket('old', conn), jest.fn());
    await auth(fakeSocket('new', conn), jest.fn());

    expect(verifyAccessToken).toHaveBeenCalledTimes(2);
    expect(conn.close).not.toHaveBeenCalled();
  });

  it('hides unknown errors behind INTERNAL and does not log the token', async () => {
    const verifyAccessToken = jest.fn().mockRejectedValue(new Error('secret detail'));
    const next = jest.fn();

    await handshakeAuth({ verifyAccessToken }, logger)(fakeSocket('the-token'), next);

    const { data } = next.mock.calls[0][0];
    expect(data.code).toBe('INTERNAL');
    expect(data.message).not.toContain('secret detail');
    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain('the-token');
  });
});
