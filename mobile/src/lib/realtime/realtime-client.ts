import {
  ClientEvent,
  RealtimeNamespace,
  ServerEvent,
  type ErrorCode,
  type RealtimeReadyEvent,
  type RoomKind,
  type WatchAck,
} from '@homecare/shared';
import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL, getAccessToken, refreshSession } from '../api-client';

/**
 * The app's one Socket.IO connection (HC-87). Spec: docs/specs/realtime-mobile.md; server contract:
 * docs/specs/realtime.md and packages/shared/src/realtime.ts.
 */
export interface RealtimeClient {
  /** Connect (no-op when already started). Call only while signed in. */
  start(): void;
  /** Disconnect and cancel any pending retry. Watched rooms are kept for the next `start()`. */
  stop(): void;
  /** Listen to a server event. Returns the unsubscribe function. */
  on<T>(event: string, handler: (payload: T) => void): () => void;
  /**
   * Join a booking or ticket room now and again after every reconnect. Returns the release
   * function. The contract has no "unwatch": the socket stays in the room until it disconnects.
   */
  watch(kind: RoomKind, id: string): () => void;
  /**
   * Called after every connection but the first. Events sent while disconnected are not replayed
   * (realtime.md step 5), so screens reload their data over REST here.
   */
  onReconnect(listener: () => void): () => void;
  /**
   * Hostname of the API replica holding the socket (`realtime.ready`), null while disconnected.
   * Lets a dev build show which replica it is on (HC-94 test on two replicas).
   */
  servedBy(): string | null;
  /** Called whenever `servedBy()` changes. Returns the unsubscribe function. */
  onServedByChange(listener: (servedBy: string | null) => void): () => void;
}

const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 30_000;

type HandshakeError = Error & { data?: { code: ErrorCode; message: string } };

/** Socket.IO is served on the API's origin; `API_BASE_URL` carries the `/api/v1` prefix. */
export function realtimeUrl(apiBaseUrl: string): string {
  return apiBaseUrl.replace(/^(https?:\/\/[^/]+).*$/, '$1') + RealtimeNamespace;
}

export function createRealtimeClient(): RealtimeClient {
  const socket: Socket = io(realtimeUrl(API_BASE_URL), {
    transports: ['websocket'],
    autoConnect: false,
    // Read on every connection attempt, so a reconnect always sends the latest access token.
    auth: (cb) => cb({ token: getAccessToken() }),
  });

  let running = false;
  let retries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let connectedBefore = false;
  /** `booking:<id>` / `ticket:<id>` -> room and the number of screens watching it */
  const watched = new Map<string, { kind: RoomKind; id: string; count: number }>();
  const reconnectListeners = new Set<() => void>();
  let servedBy: string | null = null;
  const servedByListeners = new Set<(servedBy: string | null) => void>();

  function setServedBy(next: string | null): void {
    if (next === servedBy) return;
    servedBy = next;
    for (const listener of servedByListeners) listener(next);
  }

  function sendWatch(kind: RoomKind, id: string): void {
    const event = kind === 'booking' ? ClientEvent.WATCH_BOOKING : ClientEvent.WATCH_TICKET;
    const payload = kind === 'booking' ? { bookingId: id } : { ticketId: id };
    socket.emit(event, payload, (ack: WatchAck) => {
      if (!ack.ok) console.warn(`[realtime] ${event} ${id}: ${ack.code}`);
    });
  }

  /**
   * A handshake the server refused is not retried by socket.io-client (realtime.md step 6):
   * refresh the access token first for UNAUTHENTICATED (it also expires mid-connection, step 7),
   * back off for INTERNAL and RATE_LIMITED.
   */
  async function retryAfterRefusal(code: ErrorCode | undefined): Promise<void> {
    const attempt = retries++;
    if (code === 'UNAUTHENTICATED') {
      await refreshSession();
      // Signed out (refresh token rejected): the session listener stops the client.
      if (!running || !getAccessToken()) return;
    }
    const delay =
      code === 'UNAUTHENTICATED' && attempt === 0
        ? 0
        : Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (running) socket.connect();
    }, delay);
  }

  socket.on('connect', () => {
    retries = 0;
    for (const room of watched.values()) sendWatch(room.kind, room.id);
    if (connectedBefore) for (const listener of reconnectListeners) listener();
    connectedBefore = true;
  });

  socket.on(ServerEvent.READY, (event: RealtimeReadyEvent) => setServedBy(event.servedBy));
  socket.on('disconnect', (reason) => {
    setServedBy(null);
    // Server ngắt khi access token hết hạn (15 phút, realtime.md bước 7). socket.io-client coi đây là chủ ý của
    // server nên không tự nối lại: phải làm mới token rồi nối, không thì app đứng realtime tới khi ra nền.
    if (reason === 'io server disconnect' && running) void retryAfterRefusal('UNAUTHENTICATED');
  });

  socket.on('connect_error', (error: HandshakeError) => {
    // `active`: a transport error (offline, server restarting) that socket.io-client retries itself
    if (socket.active || !running) return;
    void retryAfterRefusal(error.data?.code);
  });

  return {
    start() {
      if (running) return;
      running = true;
      retries = 0;
      socket.connect();
    },

    stop() {
      running = false;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      socket.disconnect();
      setServedBy(null);
    },

    on(event, handler) {
      socket.on(event, handler);
      return () => {
        socket.off(event, handler);
      };
    },

    watch(kind, rawId) {
      // Room names are lower-case on the server (realtime.ts `roomId`)
      const id = rawId.toLowerCase();
      const key = `${kind}:${id}`;
      const room = watched.get(key);
      if (room) {
        room.count++;
      } else {
        watched.set(key, { kind, id, count: 1 });
        if (socket.connected) sendWatch(kind, id);
      }
      return () => {
        const current = watched.get(key);
        if (current && --current.count === 0) watched.delete(key);
      };
    },

    onReconnect(listener) {
      reconnectListeners.add(listener);
      return () => {
        reconnectListeners.delete(listener);
      };
    },

    servedBy() {
      return servedBy;
    },

    onServedByChange(listener) {
      servedByListeners.add(listener);
      return () => {
        servedByListeners.delete(listener);
      };
    },
  };
}
