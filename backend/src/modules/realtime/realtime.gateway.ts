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
import { AppException } from '../../common/http/app.exception';
import { REDIS } from '../../infra/redis/redis.module';
import { TokenService } from '../identity';
import { handshakeAuth } from './handshake-auth';
import type { RealtimeSocket } from './realtime.types';
import { RoomAccessRegistry } from './room-access.registry';
import { toSocketError } from './socket-error';

const PING_COOLDOWN_MS = 1000;

@WebSocketGateway({ namespace: RealtimeNamespace })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly instance = hostname();

  @WebSocketServer()
  readonly namespace: Namespace;

  constructor(
    private readonly tokens: TokenService,
    private readonly rooms: RoomAccessRegistry,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  afterInit(namespace: Namespace): void {
    namespace.use(handshakeAuth(this.tokens, this.logger));
  }

  async handleConnection(socket: RealtimeSocket): Promise<void> {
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

  /** `resourceId` is undefined when the payload did not match the schema. */
  private async watch(
    socket: RealtimeSocket,
    kind: RoomKind,
    resourceId: string | undefined,
  ): Promise<WatchAck> {
    try {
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
    }
  }
}
