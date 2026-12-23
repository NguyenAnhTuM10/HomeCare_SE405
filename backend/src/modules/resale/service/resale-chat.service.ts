/**
 * Layer service: chat giữa người mua và người bán của một tin (spec §6.8).
 * Mọi hàm mở đầu bằng `require...` để người ngoài nhận 404. Không che số, không gắn với lịch hẹn hay KTV.
 * Spring: @Service. Đường đi: ResaleChatController → đây → ResaleChatRepository → mapper; tin mới phát qua
 * ResaleChatPublisher.
 */
import { Injectable } from '@nestjs/common';
import type {
  ResaleMessage,
  ResaleMessagePage,
  ResaleMessagesQuery,
  ResaleThread,
  ResaleThreadPage,
  ResaleThreadsQuery,
  ResaleUnread,
  SendResaleMessageInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { UserDirectoryService } from '../../identity';
import { decodeMarketCursor, encodeMarketCursor } from '../domain/market-cursor';
import { toMessage, toThread } from '../mapper/resale-chat.mapper';
import { ResaleChatRepository, type ThreadRow } from '../repository/resale-chat.repository';
import { ResaleModerationRepository } from '../repository/resale-moderation.repository';
import { ResaleAccessService } from './resale-access.service';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleChatPublisher } from './resale-chat.publisher';

/**
 * Nơi duy nhất quyết định cuộc trò chuyện còn nhắn được không. Tin ẩn vẫn nhắn được để hẹn giao máy;
 * tin đang bị khiếu nại hay bị treo, hoặc một trong hai bên bị khóa mục đồ cũ, thì chỉ xem lại.
 */
export function threadMode(thread: ThreadRow, participantBlocked = false): ResaleThread['mode'] {
  return thread.listing.suspended ||
    thread.listing.currentInspection?.disputeOpen ||
    participantBlocked
    ? 'READ_ONLY'
    : 'OPEN';
}

@Injectable()
export class ResaleChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resale: ResaleRepository,
    private readonly chats: ResaleChatRepository,
    private readonly people: UserDirectoryService,
    private readonly publisher: ResaleChatPublisher,
    private readonly access: ResaleAccessService,
    private readonly moderation: ResaleModerationRepository,
  ) {}

  // Chỉ người mua mở được, khi tin đang hiện. Tin của mình: RESALE_OWN_LISTING. Mở lại trả đúng cuộc cũ.
  async open(buyerId: string, listingId: string): Promise<ResaleThread> {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.access.assertAllowed(buyerId, tx);
      // §6.7–6.8: khóa tin để kiểm khả dụng và mở cuộc trong cùng một lượt.
      if (!(await this.resale.lockListing(listingId, null, tx)))
        throw AppException.notFound('Không tìm thấy tin đăng');
      const listing = await this.resale.findMarketListing(listingId, new Date(), tx);
      if (!listing) throw AppException.notFound('Không tìm thấy tin đăng');
      if (listing.sellerId === buyerId)
        throw AppException.conflict('RESALE_OWN_LISTING', 'Không thể mở chat với chính mình');
      return this.chats.openThread({ listingId, buyerId, sellerId: listing.sellerId }, tx);
    });
    const [thread] = await this.present(buyerId, [row]);
    return thread;
  }

  async list(userId: string, query: ResaleThreadsQuery): Promise<ResaleThreadPage> {
    const cursor = query.cursor ? decodeMarketCursor(query.cursor) : null;
    if (query.cursor && !cursor)
      throw new AppException('VALIDATION_FAILED', 'Con trỏ phân trang không hợp lệ', 400);
    if (cursor) {
      const anchor = await this.requireThread(userId, cursor.id);
      if (anchor.sellerId === userId && !anchor.lastMessageAt)
        throw AppException.notFound('Không tìm thấy cuộc trò chuyện');
    }
    const rows = await this.chats.listThreads(
      userId,
      query.limit + 1,
      cursor && {
        at: cursor.publishedAt,
        id: cursor.id,
      },
    );
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: await this.present(userId, page),
      nextCursor:
        rows.length > query.limit && last
          ? encodeMarketCursor((last.lastMessageAt ?? new Date(0)).toISOString(), last.id)
          : null,
    };
  }

  async detail(userId: string, threadId: string): Promise<ResaleThread> {
    const [thread] = await this.present(userId, [await this.requireThread(userId, threadId)]);
    return thread;
  }

  async messages(
    userId: string,
    threadId: string,
    query: ResaleMessagesQuery,
  ): Promise<ResaleMessagePage> {
    const thread = await this.requireThread(userId, threadId);
    const anchor = query.before ? await this.chats.findMessage(threadId, query.before) : null;
    if (query.before && !anchor) throw AppException.notFound('Không tìm thấy tin nhắn');
    const rows = await this.chats.listMessages(
      threadId,
      query.limit + 1,
      anchor && {
        at: anchor.createdAt,
        id: anchor.id,
      },
    );
    const items = rows.slice(0, query.limit).map((row) => toMessage(row, thread));
    return { items, nextCursor: rows.length > query.limit ? items[items.length - 1].id : null };
  }

  // Kiểm chế độ trước, ghi trong giao dịch, phát socket sau commit và chỉ khi tin mới được tạo thật.
  async send(
    userId: string,
    threadId: string,
    input: SendResaleMessageInput,
  ): Promise<ResaleMessage> {
    const reference = await this.requireThread(userId, threadId);
    const result = await this.prisma.$transaction(async (tx) => {
      // §6.8: người kia bị khóa cũng làm chat chỉ đọc; giữ khóa cả hai trước khi khóa tin.
      await this.access.lockUsers([reference.buyerId, reference.sellerId], tx);
      await this.access.assertAllowed(userId, tx);
      const otherId = reference.buyerId === userId ? reference.sellerId : reference.buyerId;
      const participantBlocked = Boolean(await this.moderation.activeBlock(otherId, tx));
      // §6.8: đọc lại chế độ dưới khóa tin để khiếu nại và gửi mới có thứ tự rõ ràng.
      if (!(await this.resale.lockListing(reference.listingId, null, tx)))
        throw AppException.notFound('Không tìm thấy cuộc trò chuyện');
      const thread = await this.chats.findThread(threadId, userId, tx);
      if (!thread) throw AppException.notFound('Không tìm thấy cuộc trò chuyện');
      const mode = threadMode(thread, participantBlocked);
      const { row, created } = await this.chats.addMessage(
        { ...input, threadId, senderId: userId },
        tx,
      );
      // Tin đã gửi vẫn được trả lại khi thử lại; tin mới ở chế độ chỉ đọc bị rollback.
      if (created && mode === 'READ_ONLY')
        throw AppException.conflict('CHAT_READ_ONLY', 'Cuộc trò chuyện đang ở chế độ chỉ đọc');
      return { thread, message: toMessage(row, thread), created };
    });
    if (result.created) await this.publisher.messageCreated(result.thread, result.message);
    return result.message;
  }

  // Cuộc chỉ đọc vẫn đánh dấu đã đọc được.
  async markRead(userId: string, threadId: string, upToMessageId: string): Promise<ResaleUnread> {
    await this.requireThread(userId, threadId);
    const anchor = await this.chats.findMessage(threadId, upToMessageId);
    if (!anchor) throw AppException.notFound('Không tìm thấy tin nhắn');
    await this.chats.markReadUpTo(
      threadId,
      userId,
      { at: anchor.createdAt, id: anchor.id },
      new Date(),
    );
    return this.unread(userId);
  }

  async unread(userId: string): Promise<ResaleUnread> {
    const counts = await this.chats.countUnread(userId);
    return { unreadCount: [...counts.values()].reduce((total, count) => total + count, 0) };
  }

  private async requireThread(userId: string, threadId: string): Promise<ThreadRow> {
    const thread = await this.chats.findThread(threadId, userId);
    if (!thread) throw AppException.notFound('Không tìm thấy cuộc trò chuyện');
    return thread;
  }

  // Dựng nhiều cuộc bằng số câu truy vấn cố định: tên, tin cuối, chưa đọc, đề nghị đều đọc theo lô.
  private async present(userId: string, rows: ThreadRow[]): Promise<ResaleThread[]> {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const otherId = (row: ThreadRow) => (row.buyerId === userId ? row.sellerId : row.buyerId);
    // §6.5: chỉ đọc tên của bên kia, mỗi tài khoản một lần ngoài giao dịch.
    const contacts = Promise.all(
      [...new Set(rows.map(otherId))].map(async (id) => {
        const contact = await this.people.getContact(id);
        return [id, contact?.fullName ?? 'Người dùng HomeCare'] as const;
      }),
    );
    const [names, last, unread, offers, available, blocked] = await Promise.all([
      contacts.then((entries) => new Map(entries)),
      this.chats.lastMessages(ids),
      this.chats.countUnread(userId, ids),
      this.chats.activeOffers(ids),
      this.resale.marketListingIds(
        rows.map((row) => row.listingId),
        new Date(),
      ),
      this.moderation.blockedAmong(rows.flatMap(({ buyerId, sellerId }) => [buyerId, sellerId])),
    ]);
    return rows.map((row) =>
      toThread(row, userId, {
        otherName: names.get(otherId(row)) ?? 'Người dùng HomeCare',
        mode: threadMode(row, blocked.has(row.buyerId) || blocked.has(row.sellerId)),
        available: available.has(row.listingId),
        last: last.get(row.id),
        unread: unread.get(row.id) ?? 0,
        offer: offers.get(row.id),
      }),
    );
  }
}
