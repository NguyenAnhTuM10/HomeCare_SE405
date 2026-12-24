/**
 * Layer repository: đọc ghi `resale_threads`, `resale_messages`, `resale_offers` cho chat và trả giá (§6.8, §6.9).
 * ResaleModerationRepository cũng đọc `resale_offers` để tìm tin có đề nghị còn hiệu lực.
 * Hàm nào nhận `userId` đều tự lọc theo hai bên của cuộc trò chuyện, nên service không thể quên kiểm quyền.
 * Spring: @Repository, Prisma thay cho JPA. Service truyền `tx` thì câu lệnh nằm trong giao dịch của service đó.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type {
  Prisma,
  ResaleMessage,
  ResaleOffer,
  ResaleOfferStatus,
  ResaleThread,
} from '../../../generated/prisma/client';

export type MessageRow = ResaleMessage & { offer: ResaleOffer | null };
export type ThreadRow = ResaleThread & {
  listing: Prisma.ResaleListingGetPayload<{ include: { currentInspection: true } }>;
};
// Vị trí trong thứ tự (thời điểm, id) giảm dần mà mọi danh sách dùng chung; thời điểm có thể trùng nhau.
export type Position = { at: Date; id: string };

const threadListing = { listing: { include: { currentInspection: true } } } as const;
const messageOrder: Prisma.ResaleMessageOrderByWithRelationInput[] = [
  { createdAt: 'desc' },
  { id: 'desc' },
];
const activeStatuses: ResaleOfferStatus[] = ['PENDING', 'ACCEPTED'];

@Injectable()
export class ResaleChatRepository {
  constructor(private readonly prisma: PrismaService) {}

  // Mở hoặc lấy lại cuộc trò chuyện; hai yêu cầu cùng lúc phải ra cùng một dòng (upsert theo khóa duy nhất).
  openThread(
    data: Pick<ResaleThread, 'listingId' | 'buyerId' | 'sellerId'>,
    tx: DbClient,
  ): Promise<ThreadRow> {
    return tx.resaleThread.upsert({
      where: { listingId_buyerId: { listingId: data.listingId, buyerId: data.buyerId } },
      create: data,
      update: {},
      include: threadListing,
    });
  }

  // §6.6: kiểm tra người báo đã từng mở chat với người bán.
  async hasBuyerThread(listingId: string, buyerId: string, tx: DbClient): Promise<boolean> {
    return Boolean(
      await tx.resaleThread.findUnique({
        where: { listingId_buyerId: { listingId, buyerId } },
        select: { id: true },
      }),
    );
  }

  // null khi không tồn tại hoặc người gọi không phải một trong hai bên.
  findThread(id: string, userId: string, tx: DbClient = this.prisma): Promise<ThreadRow | null> {
    return tx.resaleThread.findFirst({
      where: { id, OR: [{ buyerId: userId }, { sellerId: userId }] },
      include: threadListing,
    });
  }

  // Cuộc mới nhất trước; người bán chỉ thấy cuộc đã có tin nhắn.
  listThreads(userId: string, take: number, before: Position | null): Promise<ThreadRow[]> {
    // §6.8: xếp cuộc chưa có tin ở cuối và chỉ hiện cho người mua.
    const position = before
      ? before.at.getTime() === 0
        ? { lastMessageAt: null, id: { lt: before.id } }
        : {
            OR: [
              { lastMessageAt: { lt: before.at } },
              { lastMessageAt: before.at, id: { lt: before.id } },
              { lastMessageAt: null },
            ],
          }
      : {};
    return this.prisma.resaleThread.findMany({
      where: {
        OR: [{ buyerId: userId }, { sellerId: userId, lastMessageAt: { not: null } }],
        AND: [position],
      },
      include: threadListing,
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take,
    });
  }

  // Tin cuối của nhiều cuộc trong một câu truy vấn, tránh N+1 ở danh sách.
  lastMessages(threadIds: string[]): Promise<Map<string, MessageRow>> {
    return this.prisma.resaleThread
      .findMany({
        where: { id: { in: threadIds } },
        select: {
          id: true,
          messages: { orderBy: messageOrder, take: 1, include: { offer: true } },
        },
      })
      .then(
        (rows) =>
          new Map(
            rows.flatMap(({ id, messages }) => messages.map((message) => [id, message] as const)),
          ),
      );
  }

  // Số tin của bên kia chưa đọc, theo từng cuộc; không truyền `threadIds` thì tính mọi cuộc của người này.
  countUnread(userId: string, threadIds?: string[]): Promise<Map<string, number>> {
    return this.prisma.resaleMessage
      .groupBy({
        by: ['threadId'],
        where: {
          threadId: { in: threadIds },
          readAt: null,
          OR: [
            { thread: { buyerId: userId }, senderId: { not: userId } },
            { thread: { sellerId: userId }, senderId: { not: userId } },
          ],
        },
        _count: { _all: true },
      })
      .then((rows) => new Map(rows.map((row) => [row.threadId, row._count._all])));
  }

  listMessages(threadId: string, take: number, before: Position | null): Promise<MessageRow[]> {
    return this.prisma.resaleMessage.findMany({
      where: {
        threadId,
        ...(before && {
          OR: [{ createdAt: { lt: before.at } }, { createdAt: before.at, id: { lt: before.id } }],
        }),
      },
      include: { offer: true },
      orderBy: messageOrder,
      take,
    });
  }

  findMessage(threadId: string, id: string): Promise<MessageRow | null> {
    return this.prisma.resaleMessage.findFirst({
      where: { id, threadId },
      include: { offer: true },
    });
  }

  // Ghi tin và cập nhật `last_message_at` cùng giao dịch. Trùng `clientMessageId` thì trả tin cũ, `created: false`.
  async addMessage(
    data: Pick<ResaleMessage, 'threadId' | 'senderId' | 'clientMessageId' | 'body'> & {
      offerId?: string;
    },
    tx: DbClient,
  ): Promise<{ row: MessageRow; created: boolean }> {
    // §6.8: bỏ qua đụng khóa duy nhất ngay trong SQL để giao dịch vẫn đọc được tin gốc.
    const { count } = await tx.resaleMessage.createMany({
      data: { ...data, createdAt: new Date() },
      skipDuplicates: true,
    });
    const { threadId, senderId, clientMessageId } = data;
    const row = await tx.resaleMessage.findUniqueOrThrow({
      where: { threadId_senderId_clientMessageId: { threadId, senderId, clientMessageId } },
      include: { offer: true },
    });
    if (count) {
      await tx.resaleThread.updateMany({
        where: {
          id: threadId,
          OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: row.createdAt } }],
        },
        data: { lastMessageAt: row.createdAt },
      });
    }
    return { row, created: count === 1 };
  }

  // Đánh dấu tin của bên kia tới `upTo`, không đụng tin của chính người đọc.
  markReadUpTo(threadId: string, readerId: string, upTo: Position, readAt: Date): Promise<number> {
    return this.prisma.resaleMessage
      .updateMany({
        where: {
          threadId,
          senderId: { not: readerId },
          thread: { OR: [{ buyerId: readerId }, { sellerId: readerId }] },
          readAt: null,
          OR: [{ createdAt: { lt: upTo.at } }, { createdAt: upTo.at, id: { lte: upTo.id } }],
        },
        data: { readAt },
      })
      .then(({ count }) => count);
  }

  // Đề nghị PENDING hoặc ACCEPTED của từng cuộc.
  activeOffers(threadIds: string[], tx: DbClient = this.prisma): Promise<Map<string, ResaleOffer>> {
    return tx.resaleOffer
      .findMany({
        where: { threadId: { in: threadIds }, status: { in: activeStatuses } },
      })
      .then((rows) => new Map(rows.map((row) => [row.threadId, row])));
  }

  countRecentOffers(
    listingId: string,
    buyerId: string,
    since: Date,
    tx: DbClient,
  ): Promise<number> {
    return tx.resaleOffer.count({ where: { listingId, buyerId, createdAt: { gte: since } } });
  }

  createOffer(
    data: Pick<
      ResaleOffer,
      'threadId' | 'listingId' | 'buyerId' | 'amount' | 'listingPrice' | 'message'
    >,
    tx: DbClient,
  ): Promise<ResaleOffer> {
    return tx.resaleOffer.create({ data: { ...data, createdAt: new Date() } });
  }

  // null khi đề nghị không thuộc tin của người bán này.
  findOfferForSeller(id: string, sellerId: string, tx: DbClient): Promise<ResaleOffer | null> {
    return tx.resaleOffer.findFirst({ where: { id, thread: { sellerId } } });
  }

  answerOffer(
    id: string,
    status: Extract<ResaleOfferStatus, 'ACCEPTED' | 'DECLINED'>,
    respondedAt: Date,
    tx: DbClient,
  ): Promise<ResaleOffer> {
    return tx.resaleOffer.update({ where: { id }, data: { status, respondedAt } });
  }

  // Đóng mọi đề nghị còn sống khớp điều kiện, trả các id đã đóng để báo cho hai bên.
  closeOffers(where: { listingId: string; buyerId?: string }, tx: DbClient): Promise<string[]> {
    return tx.resaleOffer
      .updateManyAndReturn({
        where: { ...where, status: { in: activeStatuses } },
        data: { status: 'CLOSED' },
        select: { id: true },
      })
      .then((rows) => rows.map(({ id }) => id));
  }

  /** Giá người bán đã đồng ý cho đúng người mua này, đọc trong giao dịch đặt hàng. */
  acceptedOffers(listingIds: string[], buyerId: string, tx: DbClient) {
    return tx.resaleOffer.findMany({
      where: { listingId: { in: listingIds }, buyerId, status: 'ACCEPTED' },
      select: { listingId: true, amount: true, listingPrice: true },
    });
  }

  // Cho listener ở worker: đề nghị kèm hai người trong cuộc.
  findOffersWithPeople(
    ids: readonly string[],
  ): Promise<(ResaleOffer & { thread: Pick<ResaleThread, 'buyerId' | 'sellerId'> })[]> {
    if (!ids.length) return Promise.resolve([]);
    return this.prisma.resaleOffer.findMany({
      where: { id: { in: [...new Set(ids)] } },
      include: { thread: { select: { buyerId: true, sellerId: true } } },
    });
  }
}
