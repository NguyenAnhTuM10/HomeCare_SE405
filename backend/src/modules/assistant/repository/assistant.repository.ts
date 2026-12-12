/**
 * Layer repository (HC-53): the only place in the assistant module that queries its two tables.
 * Every read is scoped by the owner, so an id of someone else's conversation is simply "not found".
 */
import { Injectable } from '@nestjs/common';
import type {
  AssistantConversation,
  AssistantMessage,
  Prisma,
} from '../../../generated/prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { AiContent } from '../client/ai-provider.port';
import type { AssistantCard } from '@homecare/shared';

/** Position of a message in the (createdAt, id) order every list uses */
type Position = Pick<AssistantMessage, 'createdAt' | 'id'>;

export interface NewTurn {
  conversationId: string;
  userText: string;
  userAt: Date;
  replyText: string;
  replyCards: AssistantCard[];
  replySteps: AiContent[];
  replyAt: Date;
}

@Injectable()
export class AssistantRepository {
  constructor(private readonly prisma: PrismaService) {}

  createConversation(userId: string): Promise<AssistantConversation> {
    return this.prisma.assistantConversation.create({ data: { userId } });
  }

  findOwnedConversation(userId: string, id: string): Promise<AssistantConversation | null> {
    return this.prisma.assistantConversation.findFirst({ where: { id, userId } });
  }

  /** Most recently updated first */
  listConversations(userId: string, take: number): Promise<AssistantConversation[]> {
    return this.prisma.assistantConversation.findMany({
      where: { userId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  /** Null when the message is not in this conversation, so ids from other conversations are never accepted */
  findMessageIn(conversationId: string, id: string): Promise<Position | null> {
    return this.prisma.assistantMessage.findFirst({
      where: { conversationId, id },
      select: { createdAt: true, id: true },
    });
  }

  /** Newest first; `before` excludes that message and everything newer */
  listMessagesNewestFirst(
    conversationId: string,
    take: number,
    before: Position | null,
  ): Promise<AssistantMessage[]> {
    return this.prisma.assistantMessage.findMany({
      where: before ? { conversationId, OR: olderThan(before) } : { conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  /** A turn is stored whole or not at all: the customer's message and the reply, and the conversation's last activity */
  async saveTurn(turn: NewTurn): Promise<{ user: AssistantMessage; reply: AssistantMessage }> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.assistantMessage.create({
        data: {
          conversationId: turn.conversationId,
          role: 'USER',
          text: turn.userText,
          createdAt: turn.userAt,
        },
      });
      const reply = await tx.assistantMessage.create({
        data: {
          conversationId: turn.conversationId,
          role: 'ASSISTANT',
          text: turn.replyText,
          cards: turn.replyCards as unknown as Prisma.InputJsonValue,
          steps: turn.replySteps as unknown as Prisma.InputJsonValue,
          createdAt: turn.replyAt,
        },
      });
      await tx.assistantConversation.update({
        where: { id: turn.conversationId },
        data: { updatedAt: turn.replyAt },
      });
      return { user, reply };
    });
  }
}

function olderThan(position: Position): Prisma.AssistantMessageWhereInput[] {
  return [
    { createdAt: { lt: position.createdAt } },
    { createdAt: position.createdAt, id: { lt: position.id } },
  ];
}
