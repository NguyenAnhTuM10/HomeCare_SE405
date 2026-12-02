import { Logger } from '@nestjs/common';
import type { TokenService } from '../identity';
import type { RealtimeSocket } from './realtime.types';
import { toSocketError } from './socket-error';

/**
 * Authenticates the Socket.IO handshake. The global HTTP guards skip WebSocket, so this is the only
 * gate: same check as the REST API (signature, expiry, revoked session).
 */
export function handshakeAuth(tokens: Pick<TokenService, 'verifyAccessToken'>, logger: Logger) {
  // Socket.IO treats every CONNECT received before this check finishes as a new socket, so without
  // this one connection could open any number of them
  const checking = new WeakSet<object>();

  return async (socket: RealtimeSocket, next: (err?: Error) => void): Promise<void> => {
    if (checking.has(socket.conn)) {
      socket.conn.close();
      // Still call next: it lets Socket.IO discard the socket it just created
      next(new Error('Repeated CONNECT'));
      return;
    }
    checking.add(socket.conn);
    try {
      const claims = await tokens.verifyAccessToken(socket.handshake.auth.token);
      socket.data.user = { id: claims.sub, role: claims.role, sessionId: claims.sid };
      socket.data.tokenExpiresAt = claims.exp * 1000;
      next();
    } catch (error) {
      const data = toSocketError(error, logger);
      // Socket.IO delivers `data` to the client's `connect_error` handler
      next(Object.assign(new Error(data.message), { data }));
    } finally {
      checking.delete(socket.conn);
    }
  };
}
