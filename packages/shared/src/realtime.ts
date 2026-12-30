import { z } from 'zod';
import type { UserRole } from './enums';
import type { ErrorCode } from './errors';

/**
 * Socket.IO contract (owner: package 3 — realtime, notifications, support, assistant).
 * Server: backend/src/modules/realtime. Namespace: /realtime. Spec: docs/specs/realtime.md.
 * Clients connect with `transports: ['websocket']` and send the access JWT in `auth.token`.
 * A refused handshake raises `connect_error` with `error.data = { code, message }`, and
 * socket.io-client does not retry it: call `connect()` again, with backoff for INTERNAL, or after
 * refreshing the access token for UNAUTHENTICATED. RATE_LIMITED means the user already holds the
 * maximum number of sockets (5 by default): close one, or wait, before connecting again.
 *
 * The token is only checked in the handshake, so the server closes the socket when the access
 * token expires. The client may see `transport close` and reconnect on its own; either way it must
 * send a fresh token (refresh first), or the handshake fails with UNAUTHENTICATED.
 *
 * Rooms joined by the server (clients can never join rooms themselves):
 *   user:{userId}              personal notifications; joined on connect
 *   booking:{bookingId}        after `booking.watch`, if the booking module's checker allows it
 *   ticket:{ticketId}          after `ticket.watch`, if the support module's checker allows it
 *   technician:{technicianId}  not implemented (open question 1 in the spec)
 * Rooms are lost on disconnect: after reconnecting, clients send `*.watch` again.
 * `*.watch` is limited per socket (5 in flight, 20 per 10 s): over the limit the ack is
 * `{ ok: false, code: 'RATE_LIMITED' }`.
 */
export const RealtimeNamespace = '/realtime';

export const ServerEvent = {
  /** Sent once the handshake is accepted and the socket is in its `user` room */
  READY: 'realtime.ready',
  /** Answer to `realtime.ping`, sent to the caller's `user` room */
  PONG: 'realtime.pong',
  BOOKING_STATUS_CHANGED: 'booking.status_changed',
  TECHNICIAN_LOCATION: 'technician.location',
  NOTIFICATION_CREATED: 'notification.created',
  DISPATCH_OFFER: 'dispatch.offer',
  /** New booking chat message (`ChatMessage`), sent to both participants' `user` rooms */
  CHAT_MESSAGE_CREATED: 'chat.message_created',
  /** Read receipt (`ChatReadEvent`), sent to both participants' `user` rooms */
  CHAT_READ: 'chat.read',
  /** New support message (`SupportMessage`), sent to the `ticket` room */
  SUPPORT_MESSAGE_CREATED: 'support.message_created',
  /** Support ticket changed status (`SupportTicket`), sent to the `ticket` room */
  SUPPORT_TICKET_UPDATED: 'support.ticket_updated',
  /** Tin nhắn đồ cũ mới (`ResaleMessage`), gửi tới phòng `user` của cả hai bên */
  RESALE_MESSAGE_CREATED: 'resale.message_created',
  /** Đề nghị giá đổi trạng thái (`ResaleOfferUpdated`), gửi tới phòng `user` của cả hai bên */
  RESALE_OFFER_UPDATED: 'resale.offer_updated',
  /** Tin nhắn riêng mới (`DirectMessageEvent`), gửi tới phòng `user` của cả hai bên */
  DIRECT_MESSAGE_CREATED: 'direct.message_created',
  /** Lời mời nhắn tin được chấp nhận (`DirectThreadEvent`), gửi tới phòng `user` của cả hai bên */
  DIRECT_THREAD_UPDATED: 'direct.thread_updated',
  /** Đơn con đổi trạng thái (`{ sellerOrderId }`), gửi tới phòng `user` của người mua và người bán */
  ORDER_UPDATED: 'order.updated',
} as const;
export type ServerEvent = (typeof ServerEvent)[keyof typeof ServerEvent];

export const ClientEvent = {
  /** Technician app -> server, throttled server-side */
  LOCATION_UPDATE: 'technician.location.update',
  /** Ask to watch a booking; the server checks access before joining the room. Acked: `WatchAck` */
  WATCH_BOOKING: 'booking.watch',
  /** Same as `booking.watch`, for a support ticket */
  WATCH_TICKET: 'ticket.watch',
  /** No payload. Used to check that events cross API replicas. At most one per user per second;
   * extra pings get no answer */
  PING: 'realtime.ping',
} as const;

export const Room = {
  user: (id: string) => `user:${id}`,
  booking: (id: string) => `booking:${id}`,
  ticket: (id: string) => `ticket:${id}`,
};

// Lower-cased because room names are case-sensitive while database UUIDs are not
const roomId = z.uuid().toLowerCase();

export const watchBookingSchema = z.object({ bookingId: roomId }).strict();
export type WatchBookingPayload = z.infer<typeof watchBookingSchema>;

export const watchTicketSchema = z.object({ ticketId: roomId }).strict();
export type WatchTicketPayload = z.infer<typeof watchTicketSchema>;

export type WatchAck = { ok: true } | { ok: false; code: ErrorCode; message: string };

export type RoomKind = 'booking' | 'ticket';

/**
 * Decides whether a user may join a room. Implemented by the module that owns the resource.
 * Return false both for "does not exist" and "not yours": the client gets NOT_FOUND either way.
 */
export type RoomAccessChecker = (
  user: { id: string; role: UserRole },
  resourceId: string,
) => Promise<boolean>;

export interface RealtimeReadyEvent {
  /** Hostname of the API replica holding this socket */
  servedBy: string;
}

export interface RealtimePongEvent {
  /** Hostname of the API replica that received the ping */
  servedBy: string;
}

export const locationUpdateSchema = z
  .object({
    bookingId: z.uuid().toLowerCase(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracy: z.number().positive().nullable().optional(),
    mocked: z.boolean().optional(),
    recordedAt: z.number().int().nonnegative().max(8640000000000000),
  })
  .strict();
export type LocationUpdatePayload = z.infer<typeof locationUpdateSchema>;

export interface TechnicianLocationEvent {
  bookingId: string;
  lat: number;
  lng: number;
  etaSeconds: number | null;
  at: string;
}

export interface BookingStatusChangedEvent {
  bookingId: string;
  from: string;
  to: string;
  at: string;
}
