import type {
  AssistantCard,
  AssistantConversation as AssistantConversationView,
  AssistantMessage as AssistantMessageView,
} from '@homecare/shared';
import type { AssistantConversation, AssistantMessage } from '../../../generated/prisma/client';

export function toConversationView(row: AssistantConversation): AssistantConversationView {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toMessageView(row: AssistantMessage): AssistantMessageView {
  return {
    id: row.id,
    conversationId: row.conversationId,
    role: row.role,
    text: row.text,
    cards: row.cards as unknown as AssistantCard[],
    createdAt: row.createdAt.toISOString(),
  };
}
