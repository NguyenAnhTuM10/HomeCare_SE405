/** Repository tin nhắn: mọi lần đọc cuộc trò chuyện đều lọc theo người trong cuộc. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

export type ThreadKey = { userA: string; userB: string; shopId: string | null };
export type MessageKey = { threadId: string; senderId: string; clientMessageId: string };

const memberOf = (userId: string) => ({ OR: [{ userA: userId }, { userB: userId }] });
const summaryFor = (userId: string) =>
  ({
    messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
    _count: { select: { messages: { where: { senderId: { not: userId }, readAt: null } } } },
  }) satisfies Prisma.DirectThreadInclude;
export type ThreadSummaryRow = Prisma.DirectThreadGetPayload<{
  include: ReturnType<typeof summaryFor>;
}>;

@Injectable()
export class DirectRepository {
  constructor(private readonly db: PrismaService) {}

  // ---- Cuộc trò chuyện ----
  findOwnedThread(id: string, userId: string) {
    return this.db.directThread.findFirst({ where: { id, ...memberOf(userId) } });
  }

  findThread(key: ThreadKey, tx: DbClient) {
    return tx.directThread.findFirst({ where: key });
  }

  createThread(key: ThreadKey, tx: DbClient) {
    return tx.directThread.create({ data: key });
  }

  /** Kèm tin cuối và số tin chưa đọc; có `id` thì chỉ lấy một cuộc. */
  listThreads(userId: string, id?: string): Promise<ThreadSummaryRow[]> {
    return this.db.directThread.findMany({
      where: { id, ...memberOf(userId) },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      include: summaryFor(userId),
    });
  }

  // ---- Tin nhắn ----
  listMessages(threadId: string, { before, take }: { before?: string; take: number }) {
    return this.db.directMessage.findMany({
      where: { threadId, id: before ? { lt: before } : undefined },
      orderBy: { id: 'desc' },
      take,
    });
  }

  /** Mã do máy gửi đặt, nên bấm gửi lại lúc mạng chập chờn không tạo tin thứ hai. */
  findMessage(key: MessageKey, tx: DbClient) {
    return tx.directMessage.findUnique({ where: { threadId_senderId_clientMessageId: key } });
  }

  async createMessage(data: Prisma.DirectMessageUncheckedCreateInput, tx: DbClient) {
    const row = await tx.directMessage.create({ data });
    await tx.directThread.update({
      where: { id: row.threadId },
      data: { lastMessageAt: row.createdAt },
    });
    return row;
  }

  async markRead(threadId: string, senderId: string, readAt: Date) {
    await this.db.directMessage.updateMany({
      where: { threadId, senderId, readAt: null },
      data: { readAt },
    });
  }
}
