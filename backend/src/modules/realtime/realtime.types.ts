import type { DefaultEventsMap, Socket } from 'socket.io';
import type { AuthenticatedUser } from '../identity';

/** A socket that passed the handshake: `data.user` comes from the verified access token. */
export type RealtimeSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  { user: AuthenticatedUser }
>;
