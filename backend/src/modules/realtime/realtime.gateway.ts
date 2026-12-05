import { hostname } from 'node:os';
import { HttpStatus, Inject, Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import {
  ClientEvent,
  RealtimeNamespace,
  RealtimePongEvent,
  RealtimeReadyEvent,
  Room,
  RoomKind,
  ServerEvent,
  WatchAck,
  watchBookingSchema,
  watchTicketSchema,
} from '@homecare/shared';
import Redis from 'ioredis';
import type { Namespace } from 'socket.io';
import { AppConfig } from '../../common/config/app-config';
import { AppException } from '../../common/http/app.exception';
import { REDIS } from '../../infra/redis/redis.module';
import { TokenService } from '../identity';
import { connectionLimit } from './connection-limit';
import { handshakeAuth } from './handshake-auth';
import type { RealtimeSocket } from './realtime.types';
import { RoomAccessRegistry } from './room-access.registry';
import { toSocketError } from './socket-error';
import { WatchLimiter } from './watch-limiter';

const PING_COOLDOWN_MS = 1000;

@WebSocketGateway({ namespace: RealtimeNamespace })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly instance = hostname();
  private readonly watchLimiter = new WatchLimiter();

  @WebSocketServer()
  readonly namespace: Namespace;

  constructor(
    private readonly tokens: TokenService,
    private readonly rooms: RoomAccessRegistry,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: AppConfig,
  ) {}

  afterInit(namespace: Namespace): void {
    // Order matters: the connection limit needs the user that handshakeAuth sets
    namespace.use(handshakeAuth(this.tokens, this.logger));
    namespace.use(
      connectionLimit(namespace, this.config.get('REALTIME_MAX_SOCKETS_PER_USER'), this.logger),
    );
  }

  async handleConnection(socket: RealtimeSocket): Promise<void> {
    this.disconnectAtTokenExpiry(socket);
    await socket.join(Room.user(socket.data.user.id));
    const ready: RealtimeReadyEvent = { servedBy: this.instance };
    socket.emit(ServerEvent.READY, ready);
  }

  @SubscribeMessage(ClientEvent.WATCH_BOOKING)
  watchBooking(
    @ConnectedSocket() socket: RealtimeSocket,
    @MessageBody() body: unknown,
  ): Promise<WatchAck> {
    return this.watch(socket, 'booking', watchBookingSchema.safeParse(body).data?.bookingId);
  }

  @SubscribeMessage(ClientEvent.WATCH_TICKET)
  watchTicket(
    @ConnectedSocket() socket: RealtimeSocket,
    @MessageBody() body: unknown,
  ): Promise<WatchAck> {
    return this.watch(socket, 'ticket', watchTicketSchema.safeParse(body).data?.ticketId);
  }

  /**
   * Goes through the `user` room, so the caller's sockets on other replicas receive it too. It is
   * the only broadcast a client can trigger, so each user gets one per second on all replicas
   * together: otherwise N sockets pinging would make the server send N x N messages.
   */
  @SubscribeMessage(ClientEvent.PING)
  async ping(@ConnectedSocket() socket: RealtimeSocket): Promise<void> {
    const key = `realtime:ping:${socket.data.user.id}`;
    if (!(await this.redis.set(key, '1', 'PX', PING_COOLDOWN_MS, 'NX'))) return;
    const pong: RealtimePongEvent = { servedBy: this.instance };
    this.namespace.to(Room.user(socket.data.user.id)).emit(ServerEvent.PONG, pong);
  }

  /**
   * The token was only checked in the handshake, so a socket would otherwise outlive it. Closing
   * the transport (`disconnect(true)`) frees the connection; the client then has to connect again
   * with a fresh token.
   */
  private disconnectAtTokenExpiry(socket: RealtimeSocket): void {
    const timer = setTimeout(
      () => socket.disconnect(true),
      Math.max(0, socket.data.tokenExpiresAt - Date.now()),
    );
    // A pending timer must not keep the process alive on shutdown
    timer.unref();
    socket.once('disconnect', () => clearTimeout(timer));
  }

  /** `resourceId` is undefined when the payload did not match the schema. */
  private async watch(
    socket: RealtimeSocket,
    kind: RoomKind,
    resourceId: string | undefined,
  ): Promise<WatchAck> {
    // Taken before validating: malformed payloads count too
    const release = this.watchLimiter.take(socket);
    try {
      if (!release) {
        throw new AppException(
          'RATE_LIMITED',
          'Thao tác quá nhanh, vui lòng thử lại sau',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (!resourceId) {
        throw new AppException('VALIDATION_FAILED', 'Dữ liệu không hợp lệ', HttpStatus.BAD_REQUEST);
      }
      if (!(await this.rooms.canJoin(kind, socket.data.user, resourceId))) {
        // Same answer for "missing" and "not yours", so ids cannot be probed
        throw AppException.notFound();
      }
      await socket.join(Room[kind](resourceId));
      return { ok: true };
    } catch (error) {
      return { ok: false, ...toSocketError(error, this.logger) };
    } finally {
      release?.();
    }
  }
}
