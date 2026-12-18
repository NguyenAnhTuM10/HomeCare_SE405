import { Inject, Injectable } from '@nestjs/common';
import { RealtimeNamespace, Room, ServerEvent } from '@homecare/shared';
import { Emitter } from '@socket.io/redis-emitter';
import Redis from 'ioredis';
import { REDIS } from '../../infra/redis/redis.module';

/**
 * How the `worker` role, which has no Socket.IO server, pushes events to clients: it publishes to
 * Redis and whichever API replica holds the socket delivers it. In the `api` role use
 * RealtimeService.
 */
@Injectable()
export class RealtimeEmitter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Rejects when Redis did not take the event, so the caller can retry. */
  emitToUser(userId: string, event: ServerEvent, payload: object): Promise<void> {
    return this.emit(Room.user(userId), event, payload);
  }

  /** Same as `emitToUser`, for the `ticket` room of a support ticket (HC-59). */
  emitToTicket(ticketId: string, event: ServerEvent, payload: object): Promise<void> {
    return this.emit(Room.ticket(ticketId), event, payload);
  }

  private async emit(room: string, event: ServerEvent, payload: object): Promise<void> {
    // Emitter publishes without returning the promise: keep it ourselves
    let published: Promise<number> | undefined;
    const emitter = new Emitter({
      publish: (channel: string, message: Buffer) =>
        (published = this.redis.publish(channel, message)),
    });
    emitter.of(RealtimeNamespace).to(room).emit(event, payload);
    await published;
  }
}
