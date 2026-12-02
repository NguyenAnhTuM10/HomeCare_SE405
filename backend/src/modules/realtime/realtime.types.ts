import type { DefaultEventsMap, Socket } from 'socket.io';
import type { AuthenticatedUser } from '../identity';

/**
 * A socket that passed the handshake. `user` comes from the verified access token;
 * `tokenExpiresAt` is that token's expiry (epoch ms): the gateway disconnects the socket then.
 */
export type RealtimeSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  { user: AuthenticatedUser; tokenExpiresAt: number }
>;
