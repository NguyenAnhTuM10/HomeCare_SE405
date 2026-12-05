/**
 * HC-24 "done" check on the production-like stack: a client connected to one API replica receives
 * an event sent from another one.
 *
 *   pnpm stack:up
 *   pnpm --filter @homecare/backend exec tsx scripts/realtime-cross-replica.ts [baseUrl]
 *
 * Registers a throwaway account on the target, so never point it at production.
 */
import { randomBytes } from 'node:crypto';
import {
  AuthResponse,
  ClientEvent,
  RealtimeNamespace,
  RealtimePongEvent,
  RealtimeReadyEvent,
  ServerEvent,
} from '@homecare/shared';
import { io, Socket } from 'socket.io-client';

const BASE_URL = process.argv[2] ?? 'http://localhost:8080';
const MAX_ATTEMPTS = 20;
const TIMEOUT_MS = 5000;

const sockets: Socket[] = [];

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

async function registerToken(): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-client-type': 'mobile' },
    body: JSON.stringify({
      fullName: 'Realtime Check',
      email: `realtime-check-${Date.now()}@example.com`,
      password: `Aa1-${randomBytes(16).toString('hex')}`,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Register failed: HTTP ${res.status}`);
  return ((await res.json()) as AuthResponse).accessToken;
}

function nextEvent<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), TIMEOUT_MS);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function connect(token: string): Promise<{ socket: Socket; servedBy: string }> {
  const socket = io(`${BASE_URL}${RealtimeNamespace}`, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
    autoConnect: false,
  });
  sockets.push(socket);
  const ready = nextEvent<RealtimeReadyEvent>(socket, ServerEvent.READY);
  socket.connect();
  return { socket, servedBy: (await ready).servedBy };
}

async function main(): Promise<void> {
  const token = await registerToken();
  const first = await connect(token);
  log(`Socket 1 is on replica ${first.servedBy}`);

  let second = await connect(token);
  for (let attempt = 1; second.servedBy === first.servedBy; attempt++) {
    if (attempt === MAX_ATTEMPTS) {
      throw new Error(
        `${MAX_ATTEMPTS} connections all reached replica ${first.servedBy}. ` +
          'Is more than one API replica running?',
      );
    }
    second.socket.disconnect();
    second = await connect(token);
  }
  log(`Socket 2 is on replica ${second.servedBy}`);

  const pong = nextEvent<RealtimePongEvent>(first.socket, ServerEvent.PONG);
  second.socket.emit(ClientEvent.PING);
  const { servedBy } = await pong;
  if (servedBy !== second.servedBy) {
    throw new Error(`Pong came from ${servedBy}, expected ${second.servedBy}`);
  }
  log(`PASS: socket 1 on ${first.servedBy} received an event sent from ${servedBy}`);
}

main()
  .catch((error: unknown) => {
    console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(() => sockets.forEach((socket) => socket.disconnect()));
