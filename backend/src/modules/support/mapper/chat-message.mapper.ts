/** Layer mapper (HC-45): `chat_messages` row → `ChatMessage` the app receives (REST and socket). */
import type { ChatMessage, ChatParticipantRole } from '@homecare/shared';
import type { ChatMessage as ChatMessageRow } from '../../../generated/prisma/client';

export function toChatMessage(row: ChatMessageRow): ChatMessage {
  return {
    id: row.id,
    bookingId: row.bookingId,
    // Only CUSTOMER or TECHNICIAN are ever written (service/chat.service.ts)
    senderRole: row.senderRole as ChatParticipantRole,
    body: row.body,
    masked: row.maskedKinds.length > 0,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  };
}
