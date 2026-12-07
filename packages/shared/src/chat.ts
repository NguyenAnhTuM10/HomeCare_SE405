import { z } from 'zod';

/**
 * Chat between a customer and the technician assigned to their booking (owner: package 3).
 * Server: backend/src/modules/support. Spec: docs/specs/booking-chat.md.
 * Messages are sent over REST; new messages and read receipts arrive on the socket, in the
 * caller's `user` room (`chat.message_created`, `chat.read`). After reconnecting, reload over REST.
 */
export const CHAT_MESSAGE_MAX_LENGTH = 1000;

export const ChatMode = {
  OPEN: 'OPEN',
  /** Old messages stay readable; sending is refused with CHAT_READ_ONLY */
  READ_ONLY: 'READ_ONLY',
} as const;
export type ChatMode = (typeof ChatMode)[keyof typeof ChatMode];

export type ChatParticipantRole = 'CUSTOMER' | 'TECHNICIAN';

export const sendChatMessageSchema = z
  .object({ body: z.string().trim().min(1).max(CHAT_MESSAGE_MAX_LENGTH) })
  .strict();
export type SendChatMessageInput = z.infer<typeof sendChatMessageSchema>;

export const chatMessagesQuerySchema = z
  .object({
    /** Id of the oldest message already loaded: returns the messages before it */
    before: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();
export type ChatMessagesQuery = z.infer<typeof chatMessagesQuerySchema>;

export const markChatReadSchema = z
  .object({
    /** Newest message the user has seen: the other side's messages up to it become read */
    upToMessageId: z.uuid(),
  })
  .strict();
export type MarkChatReadInput = z.infer<typeof markChatReadSchema>;

export interface ChatSummary {
  bookingId: string;
  mode: ChatMode;
  /** Messages from the other side not read yet */
  unreadCount: number;
}

export interface ChatMessage {
  id: string;
  bookingId: string;
  senderRole: ChatParticipantRole;
  /** Phone numbers and social links are already replaced by the server */
  body: string;
  /** True when the server hid something in this message */
  masked: boolean;
  createdAt: string;
  /** When the recipient read it */
  readAt: string | null;
}

export interface ChatMessagePage {
  /** Newest first */
  items: ChatMessage[];
  /** Pass as `before` to load older messages; null when there are none */
  nextCursor: string | null;
}

export interface ChatUnreadCount {
  unreadCount: number;
}

/** Payload of `chat.read` */
export interface ChatReadEvent {
  bookingId: string;
  readerRole: ChatParticipantRole;
  upToMessageId: string;
  readAt: string;
}
