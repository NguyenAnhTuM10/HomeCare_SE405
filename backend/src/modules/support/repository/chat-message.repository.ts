/**
 * Layer repository (HC-45): the only place in the support module that queries `chat_messages`.
 * A chat is one booking with its current technician, so every query is scoped by `ChatScope`.
 */
import { Injectable } from '@nestjs/common';
import type { ChatParticipantRole } from '@homecare/shared';
import type { ChatMessage, Prisma } from '../../../generated/prisma/client';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { ChatMaskKind } from '../domain/chat-mask';

export interface ChatScope {
  bookingId: string;
  technicianId: string;
}

/** Position of a message in the (createdAt, id) order every list uses */
type Position = Pick<ChatMessage, 'createdAt' | 'id'>;

@Injectable()
export class ChatMessageRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Null when the message is not in this chat, so ids from other chats are never accepted */
  findInChat(chat: ChatScope, id: string, tx?: DbClient): Promise<ChatMessage | null> {
    return (tx ?? this.prisma).chatMessage.findFirst({ where: { ...chat, id } });
  }

  /** Newest first; `before` excludes that message and everything newer */
  listNewestFirst(
    chat: ChatScope,
    take: number,
    before: Position | null,
    tx?: DbClient,
  ): Promise<ChatMessage[]> {
    return (tx ?? this.prisma).chatMessage.findMany({
      where: before ? { ...chat, OR: olderThan(before) } : chat,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  create(
    data: {
      bookingId: string;
      technicianId: string;
      senderId: string;
      senderRole: ChatParticipantRole;
      body: string;
      maskedKinds: ChatMaskKind[];
    },
    tx?: DbClient,
  ): Promise<ChatMessage> {
    return (tx ?? this.prisma).chatMessage.create({ data });
  }

  /** Marks the other side's unread messages up to `upTo` (inclusive); returns how many changed */
  async markReadUpTo(
    chat: ChatScope,
    readerRole: ChatParticipantRole,
    upTo: Position,
    readAt: Date,
    tx?: DbClient,
  ): Promise<number> {
    const { count } = await (tx ?? this.prisma).chatMessage.updateMany({
      where: {
        ...chat,
        senderRole: { not: readerRole },
        readAt: null,
        OR: [...olderThan(upTo), { createdAt: upTo.createdAt, id: upTo.id }],
      },
      data: { readAt },
    });
    return count;
  }

  countUnread(chat: ChatScope, readerRole: ChatParticipantRole, tx?: DbClient): Promise<number> {
    return (tx ?? this.prisma).chatMessage.count({
      where: { ...chat, senderRole: { not: readerRole }, readAt: null },
    });
  }

  findLatestTechnicianMessage(chat: ChatScope, tx: DbClient) {
    return tx.chatMessage.findFirst({
      where: { ...chat, senderId: chat.technicianId, senderRole: 'TECHNICIAN' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, createdAt: true },
    });
  }

  /** Messages of this sender in which something was masked, every booking */
  countMaskedBySender(senderId: string, tx?: DbClient): Promise<number> {
    return (tx ?? this.prisma).chatMessage.count({
      where: { senderId, maskedKinds: { isEmpty: false } },
    });
  }
}

function olderThan(position: Position): Prisma.ChatMessageWhereInput[] {
  return [
    { createdAt: { lt: position.createdAt } },
    { createdAt: position.createdAt, id: { lt: position.id } },
  ];
}
