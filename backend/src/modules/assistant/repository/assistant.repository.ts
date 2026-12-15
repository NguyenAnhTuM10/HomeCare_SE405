/**
 * Layer repository (HC-53): the only place in the assistant module that queries its two tables.
 * Every read is scoped by the owner, so an id of someone else's conversation is simply "not found".
 */
import { Injectable } from '@nestjs/common';
import type { AssistantCard } from '@homecare/shared';
import type {
  AssistantConversation,
  AssistantMessage,
  Prisma,
} from '../../../generated/prisma/client';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { AiContent } from '../client/ai-provider.port';

/** Position of a message in the (createdAt, id) order every list uses */
type Position = Pick<AssistantMessage, 'createdAt' | 'id'>;

export interface NewMessage {
  conversationId: string;
  role: AssistantMessage['role'];
  text: string;
  /** Assistant messages only */
  cards?: AssistantCard[];
  /** Assistant messages only: the model and tool contents of the turn */
  steps?: AiContent[];
  createdAt: Date;
}

@Injectable()
export class AssistantRepository {
  constructor(private readonly prisma: PrismaService) {}

  createConversation(userId: string, tx?: DbClient): Promise<AssistantConversation> {
    return (tx ?? this.prisma).assistantConversation.create({ data: { userId } });
  }

  findOwnedConversation(
    userId: string,
    id: string,
    tx?: DbClient,
  ): Promise<AssistantConversation | null> {
    return (tx ?? this.prisma).assistantConversation.findFirst({ where: { id, userId } });
  }

  /** Most recently updated first */
  listConversations(userId: string, take: number, tx?: DbClient): Promise<AssistantConversation[]> {
    return (tx ?? this.prisma).assistantConversation.findMany({
      where: { userId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  /** Null when the message is not in this conversation, so ids from other conversations are never accepted */
  findMessageIn(conversationId: string, id: string, tx?: DbClient): Promise<Position | null> {
    return (tx ?? this.prisma).assistantMessage.findFirst({
      where: { conversationId, id },
      select: { createdAt: true, id: true },
    });
  }

  /** Newest first; `before` excludes that message and everything newer */
  listMessagesNewestFirst(
    conversationId: string,
    take: number,
    before: Position | null,
    tx?: DbClient,
  ): Promise<AssistantMessage[]> {
    return (tx ?? this.prisma).assistantMessage.findMany({
      where: before ? { conversationId, OR: olderThan(before) } : { conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  createMessage(message: NewMessage, tx?: DbClient): Promise<AssistantMessage> {
    return (tx ?? this.prisma).assistantMessage.create({
      data: {
        conversationId: message.conversationId,
        role: message.role,
        text: message.text,
        ...(message.cards && { cards: message.cards as unknown as Prisma.InputJsonValue }),
        ...(message.steps && { steps: message.steps as unknown as Prisma.InputJsonValue }),
        createdAt: message.createdAt,
      },
    });
  }

  /** The conversation's last activity, which orders the conversation list */
  touchConversation(id: string, at: Date, tx?: DbClient): Promise<AssistantConversation> {
    return (tx ?? this.prisma).assistantConversation.update({
      where: { id },
      data: { updatedAt: at },
    });
  }
}

function olderThan(position: Position): Prisma.AssistantMessageWhereInput[] {
  return [
    { createdAt: { lt: position.createdAt } },
    { createdAt: position.createdAt, id: { lt: position.id } },
  ];
}
