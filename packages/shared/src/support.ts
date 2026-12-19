import { z } from 'zod';

/**
 * Support tickets and support chat (owner: package 3). Server: backend/src/modules/support.
 * Spec: docs/specs/support.md.
 *
 * A customer opens a ticket; the bot (HC-95) answers first, then staff (ADMIN) take over. Messages are
 * sent over REST. Live updates arrive in the `ticket:{ticketId}` room: send `ticket.watch` from the
 * ticket screen (customer: own tickets, ADMIN: any). After reconnecting, watch again and reload over REST.
 */
export const SUPPORT_MESSAGE_MAX_LENGTH = 2000;

export const SupportTicketStatus = {
  /** The bot answers; the customer can ask for a person at any time */
  BOT: 'BOT',
  /** In the staff queue, nobody has answered yet */
  WAITING_STAFF: 'WAITING_STAFF',
  /** A staff member has answered; the bot stays silent */
  IN_PROGRESS: 'IN_PROGRESS',
  /** Closed by the customer or staff; read only */
  RESOLVED: 'RESOLVED',
} as const;
export type SupportTicketStatus = (typeof SupportTicketStatus)[keyof typeof SupportTicketStatus];
export const supportTicketStatusSchema = z.enum([
  'BOT',
  'WAITING_STAFF',
  'IN_PROGRESS',
  'RESOLVED',
]);

/** Who wrote a message or made a change. STAFF = a user with role ADMIN */
export type SupportActorKind = 'CUSTOMER' | 'STAFF' | 'BOT' | 'SYSTEM';

/** Why the ticket went to staff */
export const SupportHandoffReason = {
  /** No bot is running: tickets go straight to the staff queue */
  NO_BOT: 'NO_BOT',
  CUSTOMER_REQUEST: 'CUSTOMER_REQUEST',
  MONEY: 'MONEY',
  SAFETY: 'SAFETY',
  /** The bot could not solve it after 2 attempts */
  BOT_UNRESOLVED: 'BOT_UNRESOLVED',
  /** A staff member answered while the bot was still in charge */
  STAFF_TAKEOVER: 'STAFF_TAKEOVER',
} as const;
export type SupportHandoffReason = (typeof SupportHandoffReason)[keyof typeof SupportHandoffReason];
/** Reasons the bot may give to `SupportTicketService.handoffToStaff` */
export type SupportBotHandoffReason = 'MONEY' | 'SAFETY' | 'BOT_UNRESOLVED' | 'CUSTOMER_REQUEST';

const messageBody = z.string().trim().min(1).max(SUPPORT_MESSAGE_MAX_LENGTH);

export const createSupportTicketSchema = z
  .object({
    /** Booking the question is about; must be one of the customer's own bookings */
    bookingId: z.uuid().optional(),
    /** First message of the conversation */
    message: messageBody,
  })
  .strict();
export type CreateSupportTicketInput = z.infer<typeof createSupportTicketSchema>;

export const supportTicketsQuerySchema = z
  .object({
    status: supportTicketStatusSchema.optional(),
    /** Id of the last ticket already loaded: returns the tickets after it */
    before: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type SupportTicketsQuery = z.infer<typeof supportTicketsQuerySchema>;

export const sendSupportMessageSchema = z.object({ body: messageBody }).strict();
export type SendSupportMessageInput = z.infer<typeof sendSupportMessageSchema>;

export const supportMessagesQuerySchema = z
  .object({
    /** Id of the oldest message already loaded: returns the messages before it */
    before: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();
export type SupportMessagesQuery = z.infer<typeof supportMessagesQuerySchema>;

export interface SupportTicket {
  id: string;
  customerId: string;
  bookingId: string | null;
  status: SupportTicketStatus;
  /** Set once the ticket has gone to staff */
  handoffReason: SupportHandoffReason | null;
  /** Staff member who answered first; null until then */
  assigneeId: string | null;
  lastMessageAt: string;
  resolvedAt: string | null;
  createdAt: string;
}

export interface SupportTicketPage {
  /** Most recent activity first */
  items: SupportTicket[];
  /** Pass as `before` to load more; null when there are none */
  nextCursor: string | null;
}

export interface SupportMessage {
  id: string;
  ticketId: string;
  /** Staff identities are not shown to customers */
  senderKind: SupportActorKind;
  body: string;
  createdAt: string;
}

export interface SupportMessagePage {
  /** Newest first */
  items: SupportMessage[];
  /** Pass as `before` to load older messages; null when there are none */
  nextCursor: string | null;
}

/**
 * Outbox events of the support module (consumed in the worker). Handlers must be idempotent.
 * The bot (HC-95) listens to `support.message_created` and answers customer messages of tickets
 * in status BOT through `SupportTicketService.postBotMessage`.
 */
export const SupportOutboxEvent = {
  MESSAGE_CREATED: 'support.message_created',
  TICKET_STATUS_CHANGED: 'support.ticket_status_changed',
} as const;

export const supportMessageCreatedEventSchema = z
  .object({
    ticketId: z.uuid(),
    messageId: z.uuid(),
    customerId: z.uuid(),
    bookingId: z.uuid().nullable(),
    senderKind: z.enum(['CUSTOMER', 'STAFF', 'BOT', 'SYSTEM']),
    /** Ticket status right after the message was saved */
    ticketStatus: supportTicketStatusSchema,
    occurredAt: z.iso.datetime(),
  })
  .strict();
export type SupportMessageCreatedEvent = z.infer<typeof supportMessageCreatedEventSchema>;

export const supportTicketStatusChangedEventSchema = z
  .object({
    ticketId: z.uuid(),
    customerId: z.uuid(),
    from: supportTicketStatusSchema.nullable(),
    to: supportTicketStatusSchema,
    reason: z
      .enum(['NO_BOT', 'CUSTOMER_REQUEST', 'MONEY', 'SAFETY', 'BOT_UNRESOLVED', 'STAFF_TAKEOVER'])
      .nullable(),
    occurredAt: z.iso.datetime(),
  })
  .strict();
export type SupportTicketStatusChangedEvent = z.infer<typeof supportTicketStatusChangedEventSchema>;
