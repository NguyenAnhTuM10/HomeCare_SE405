import { HttpStatus, Logger } from '@nestjs/common';
import { Room } from '@homecare/shared';
import type { Namespace } from 'socket.io';
import { AppException } from '../../common/http/app.exception';
import type { RealtimeSocket } from './realtime.types';
import { toSocketError } from './socket-error';

/**
 * Caps how many sockets one user may hold open at once, on all replicas together (with the Redis
 * adapter `fetchSockets` asks every replica). Must run after `handshakeAuth`, which sets
 * `socket.data.user`. The new socket joins its `user` room only after this check, so it is not
 * counted. Sockets that finish the handshake at the same instant can overshoot the cap by a few:
 * the cap bounds resource use, it is not a security boundary.
 */
export function connectionLimit(namespace: Pick<Namespace, 'in'>, max: number, logger: Logger) {
  return async (socket: RealtimeSocket, next: (err?: Error) => void): Promise<void> => {
    try {
      const open = await namespace.in(Room.user(socket.data.user.id)).fetchSockets();
      if (open.length >= max) {
        throw new AppException(
          'RATE_LIMITED',
          'Bạn đang mở quá nhiều kết nối, vui lòng đóng bớt rồi thử lại',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      next();
    } catch (error) {
      const data = toSocketError(error, logger);
      next(Object.assign(new Error(data.message), { data }));
    }
  };
}
