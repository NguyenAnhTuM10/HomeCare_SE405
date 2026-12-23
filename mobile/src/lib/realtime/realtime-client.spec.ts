/// <reference types="jest" />
import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSession } from '../api-client';
import { createRealtimeClient, realtimeUrl } from './realtime-client';

jest.mock('socket.io-client', () => ({ __esModule: true, io: jest.fn() }));

jest.mock('../api-client', () => ({
  __esModule: true,
  API_BASE_URL: 'http://192.168.1.5:4000/api/v1',
  getAccessToken: jest.fn(),
  refreshSession: jest.fn(),
}));

type Handler = (...args: unknown[]) => void;

/** The parts of a socket.io-client `Socket` the client uses, driven by the test as the server. */
class FakeSocket {
  connected = false;
  active = false;
  readonly emitted: { event: string; payload: unknown; ack: Handler }[] = [];
  private readonly handlers = new Map<string, Set<Handler>>();

  connect = jest.fn(() => {
    this.active = true;
  });

  disconnect = jest.fn(() => {
    this.active = false;
    this.connected = false;
  });

  on(event: string, handler: Handler): this {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(handler);
    return this;
  }

  off(event: string, handler: Handler): this {
    this.handlers.get(event)?.delete(handler);
    return this;
  }

  emit(event: string, payload: unknown, ack: Handler): this {
    this.emitted.push({ event, payload, ack });
    return this;
  }

  fire(event: string, ...args: unknown[]): void {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }

  /** Handshake accepted */
  accept(): void {
    this.connected = true;
    this.fire('connect');
  }

  /** Handshake refused by the server middleware: socket.io-client stops retrying */
  refuse(code: string): void {
    this.active = false;
    this.fire('connect_error', Object.assign(new Error(code), { data: { code, message: code } }));
  }

  /** Transport failure: socket.io-client retries on its own */
  transportError(): void {
    this.fire('connect_error', new Error('websocket error'));
  }

  /** Mất kết nối tầng transport: socket.io-client tự nối lại. */
  drop(): void {
    this.connected = false;
    this.fire('disconnect', 'transport close');
  }

  /** `socket.disconnect(true)` ở server, ví dụ khi access token hết hạn. Lý do đã thử với socket.io thật. */
  cutByServer(): void {
    this.connected = false;
    this.active = false;
    this.fire('disconnect', 'io server disconnect');
  }
}

const BOOKING_ID = '0b7d1a4e-3c2f-4e8a-9d6b-5f1c2a3b4c5d';

describe('realtime client', () => {
  let socket: FakeSocket;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    socket = new FakeSocket();
    jest.mocked(io).mockReturnValue(socket as unknown as Socket);
    jest.mocked(getAccessToken).mockReturnValue('access-1');
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('connects to /realtime on the API origin over websocket only', () => {
    createRealtimeClient().start();

    expect(io).toHaveBeenCalledWith(
      'http://192.168.1.5:4000/realtime',
      expect.objectContaining({ transports: ['websocket'], autoConnect: false }),
    );
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('builds the URL from a tunnel address too', () => {
    expect(realtimeUrl('https://abc-4000.asse.devtunnels.ms/api/v1')).toBe(
      'https://abc-4000.asse.devtunnels.ms/realtime',
    );
  });

  it('reads the access token on every connection attempt', () => {
    createRealtimeClient();
    const { auth } = jest.mocked(io).mock.calls[0][1] as {
      auth: (cb: (data: object) => void) => void;
    };
    const send = jest.fn();

    auth(send);
    jest.mocked(getAccessToken).mockReturnValue('access-2');
    auth(send);

    expect(send.mock.calls).toEqual([[{ token: 'access-1' }], [{ token: 'access-2' }]]);
  });

  it('refreshes the token and reconnects at once when the handshake is UNAUTHENTICATED', async () => {
    jest.mocked(refreshSession).mockImplementation(async () => {
      jest.mocked(getAccessToken).mockReturnValue('access-2');
      return null;
    });
    createRealtimeClient().start();

    socket.refuse('UNAUTHENTICATED');
    await jest.advanceTimersByTimeAsync(0);

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

  it('stops when the refresh signs the user out', async () => {
    jest.mocked(refreshSession).mockImplementation(async () => {
      jest.mocked(getAccessToken).mockReturnValue(null);
      return null;
    });
    createRealtimeClient().start();

    socket.refuse('UNAUTHENTICATED');
    await jest.advanceTimersByTimeAsync(60_000);

    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('backs off after INTERNAL and RATE_LIMITED, and resets once connected', async () => {
    createRealtimeClient().start();

    socket.refuse('INTERNAL');
    await jest.advanceTimersByTimeAsync(999);
    expect(socket.connect).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(socket.connect).toHaveBeenCalledTimes(2);

    socket.refuse('RATE_LIMITED');
    await jest.advanceTimersByTimeAsync(1_999);
    expect(socket.connect).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(socket.connect).toHaveBeenCalledTimes(3);

    socket.accept();
    socket.refuse('INTERNAL');
    await jest.advanceTimersByTimeAsync(1_000);
    expect(socket.connect).toHaveBeenCalledTimes(4);
  });

  it('leaves transport errors to socket.io-client', async () => {
    createRealtimeClient().start();

    socket.transportError();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(refreshSession).not.toHaveBeenCalled();
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('làm mới token rồi nối lại khi server ngắt vì token hết hạn', async () => {
    jest.mocked(refreshSession).mockResolvedValue(null);
    const client = createRealtimeClient();
    const reload = jest.fn();
    client.onReconnect(reload);
    client.start();
    socket.accept();

    socket.cutByServer();
    await jest.advanceTimersByTimeAsync(0);
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(socket.connect).toHaveBeenCalledTimes(2);

    socket.accept();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('mất mạng đúng lúc token hết hạn thì vẫn thử lại tới khi làm mới được', async () => {
    // Lỗi mạng: refreshSession trả null và giữ token cũ, nên lần nối kế tiếp bị từ chối.
    jest.mocked(refreshSession).mockResolvedValue(null);
    createRealtimeClient().start();
    socket.accept();

    socket.cutByServer();
    await jest.advanceTimersByTimeAsync(0);
    socket.refuse('UNAUTHENTICATED');
    await jest.advanceTimersByTimeAsync(2_000);

    expect(refreshSession).toHaveBeenCalledTimes(2);
    expect(socket.connect).toHaveBeenCalledTimes(3);
  });

  it('không nối lại khi chính app ngắt hoặc chỉ mất transport', async () => {
    const client = createRealtimeClient();
    client.start();
    socket.accept();
    socket.drop();
    client.stop();
    socket.cutByServer();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(refreshSession).not.toHaveBeenCalled();
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending retry on stop', async () => {
    const client = createRealtimeClient();
    client.start();

    socket.refuse('INTERNAL');
    client.stop();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('watches rooms again after a reconnect and tells screens to reload', () => {
    const client = createRealtimeClient();
    const reload = jest.fn();
    client.onReconnect(reload);
    client.start();
    socket.accept();

    client.watch('booking', BOOKING_ID.toUpperCase());
    expect(socket.emitted.map((e) => [e.event, e.payload])).toEqual([
      ['booking.watch', { bookingId: BOOKING_ID }],
    ]);
    expect(reload).not.toHaveBeenCalled();

    socket.drop();
    socket.accept();

    expect(socket.emitted).toHaveLength(2);
    expect(socket.emitted[1].payload).toEqual({ bookingId: BOOKING_ID });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('sends rooms watched before the socket connected once it does', () => {
    const client = createRealtimeClient();
    client.watch('ticket', BOOKING_ID);
    expect(socket.emitted).toHaveLength(0);

    client.start();
    socket.accept();

    expect(socket.emitted.map((e) => [e.event, e.payload])).toEqual([
      ['ticket.watch', { ticketId: BOOKING_ID }],
    ]);
  });

  it('keeps a room until every screen watching it has released it', () => {
    const client = createRealtimeClient();
    client.start();
    socket.accept();
    const releaseList = client.watch('booking', BOOKING_ID);
    const releaseDetail = client.watch('booking', BOOKING_ID);
    expect(socket.emitted).toHaveLength(1);

    releaseList();
    socket.drop();
    socket.accept();
    expect(socket.emitted).toHaveLength(2);

    releaseDetail();
    socket.drop();
    socket.accept();
    expect(socket.emitted).toHaveLength(2);
  });

  it('logs a refused watch', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = createRealtimeClient();
    client.start();
    socket.accept();

    client.watch('booking', BOOKING_ID);
    socket.emitted[0].ack({ ok: false, code: 'NOT_FOUND', message: 'Không tìm thấy' });

    expect(warn).toHaveBeenCalledWith(`[realtime] booking.watch ${BOOKING_ID}: NOT_FOUND`);
    warn.mockRestore();
  });

  it('tracks the replica holding the socket from realtime.ready until disconnected', () => {
    const client = createRealtimeClient();
    const changes = jest.fn();
    client.onServedByChange(changes);
    client.start();
    socket.accept();
    expect(client.servedBy()).toBeNull();

    socket.fire('realtime.ready', { servedBy: 'api-1' });
    expect(client.servedBy()).toBe('api-1');

    socket.drop();
    expect(client.servedBy()).toBeNull();

    socket.accept();
    socket.fire('realtime.ready', { servedBy: 'api-2' });
    client.stop();

    expect(client.servedBy()).toBeNull();
    expect(changes.mock.calls).toEqual([['api-1'], [null], ['api-2'], [null]]);
  });

  it('delivers server events until unsubscribed', () => {
    const client = createRealtimeClient();
    const handler = jest.fn();
    const off = client.on('notification.created', handler);

    socket.fire('notification.created', { id: 'n1' });
    off();
    socket.fire('notification.created', { id: 'n2' });

    expect(handler.mock.calls).toEqual([[{ id: 'n1' }]]);
  });
});
