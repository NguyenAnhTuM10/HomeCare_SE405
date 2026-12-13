import { z } from 'zod';
import type { BookingListItem } from './booking';
import type { QuoteResponse } from './catalog';
import type { ServiceDomain } from './enums';

/**
 * Trợ lý AI đặt lịch bằng chat (owner: gói 3). Server: backend/src/modules/assistant. Spec: docs/specs/assistant.md.
 * Khách gửi tin qua REST và nhận câu trả lời trong cùng response. `cards` do server dựng từ kết quả công cụ
 * (dịch vụ, báo giá, đơn), nên app hiển thị số tiền và trạng thái từ thẻ chứ không từ chữ của model.
 */
export const ASSISTANT_MESSAGE_MAX_LENGTH = 1000;

export const sendAssistantMessageSchema = z
  .object({ text: z.string().trim().min(1).max(ASSISTANT_MESSAGE_MAX_LENGTH) })
  .strict();
export type SendAssistantMessageInput = z.infer<typeof sendAssistantMessageSchema>;

export const assistantConversationsQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(50).default(20) })
  .strict();
export type AssistantConversationsQuery = z.infer<typeof assistantConversationsQuerySchema>;

export const assistantMessagesQuerySchema = z
  .object({
    /** Id of the oldest message already loaded: returns the messages before it */
    before: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();
export type AssistantMessagesQuery = z.infer<typeof assistantMessagesQuerySchema>;

export type AssistantMessageRole = 'USER' | 'ASSISTANT';

/** One service in a `SERVICES` card, same fields the catalog screen shows */
export interface AssistantServiceItem {
  id: string;
  domain: ServiceDomain;
  title: string;
  subtitle: string;
  basePrice: number;
  durationMin: number;
  responseLabel: string | null;
}

export type AssistantCard =
  | { type: 'SERVICES'; items: AssistantServiceItem[] }
  | { type: 'QUOTE'; serviceTitle: string; quote: QuoteResponse }
  | { type: 'BOOKINGS'; items: BookingListItem[] };

export interface AssistantConversation {
  id: string;
  createdAt: string;
  /** Last time a message was added */
  updatedAt: string;
}

export interface AssistantConversationList {
  /** Most recently updated first */
  items: AssistantConversation[];
}

export interface AssistantMessage {
  id: string;
  conversationId: string;
  role: AssistantMessageRole;
  text: string;
  /** Only the assistant's messages carry cards */
  cards: AssistantCard[];
  createdAt: string;
}

export interface AssistantMessagePage {
  /** Newest first */
  items: AssistantMessage[];
  /** Pass as `before` to load older messages; null when there are none */
  nextCursor: string | null;
}

export interface SendAssistantMessageResponse {
  userMessage: AssistantMessage;
  reply: AssistantMessage;
}
