/** Service nhắn tin: bạn bè với nhau, khách với gian hàng, gian hàng với người giới thiệu. Tin mới báo qua socket. */
import { Injectable, Logger } from '@nestjs/common';
import {
  itemRefKey,
  ServerEvent,
  type DirectMessage,
  type DirectThread,
  type OpenDirectThreadInput,
  type SendDirectMessageInput,
  type SocialCursorQuery,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { itemColumns, refOf } from '../../../common/market/item-ref';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { DirectMessage as MessageRow } from '../../../generated/prisma/client';
import { CommunityDirectoryService } from '../../community';
import { MarketItemService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import { RealtimeEmitter } from '../../realtime';
import { ShopCatalogService } from '../../shop';
import { cursorId, pageOf } from '../domain/cursor';
import { messageDto, threadDto } from '../mapper/direct.mapper';
import { DirectRepository } from '../repository/direct.repository';
import { SocialService } from './social.service';

type Members = { userA: string; userB: string };
const peerOf = (userId: string, { userA, userB }: Members) => (userA === userId ? userB : userA);
const missingThread = () => AppException.notFound('Không tìm thấy cuộc trò chuyện');

@Injectable()
export class DirectService {
  private readonly logger = new Logger(DirectService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly direct: DirectRepository,
    private readonly social: SocialService,
    private readonly people: PeopleDirectoryService,
    private readonly community: CommunityDirectoryService,
    private readonly market: MarketItemService,
    private readonly realtime: RealtimeEmitter,
    private readonly shops: ShopCatalogService,
  ) {}

  // ---- Cuộc trò chuyện ----
  /** Người nhận suy ra từ trang cá nhân hoặc gian hàng, app không bao giờ gửi id tài khoản. */
  async open(userId: string, input: OpenDirectThreadInput) {
    const { peer, shopId } = await this.recipient(userId, input);
    const [userA, userB] = [userId, peer].sort();
    const thread = await this.db.$transaction(async (tx) => {
      await this.people.lockPair(userA, userB, tx);
      const existing = await this.direct.findThread({ userA, userB, shopId }, tx);
      if (existing) return existing;
      await this.assertCanSend(userId, peer, shopId, tx);
      return this.direct.createThread({ userA, userB, shopId }, tx);
    });
    return this.detail(userId, thread.id);
  }

  async detail(userId: string, id: string) {
    const [thread] = await this.presentThreads(userId, id);
    if (!thread) throw missingThread();
    return thread;
  }

  list(userId: string) {
    return this.presentThreads(userId);
  }

  async read(userId: string, threadId: string) {
    const thread = await this.ownedThread(userId, threadId);
    await this.direct.markRead(threadId, peerOf(userId, thread), new Date());
  }

  // ---- Tin nhắn ----
  async messages(userId: string, threadId: string, { cursor, limit }: SocialCursorQuery) {
    await this.ownedThread(userId, threadId);
    const rows = await this.direct.listMessages(threadId, {
      before: cursorId(cursor),
      take: limit + 1,
    });
    const { page, nextCursor } = pageOf(rows, limit, (row) => row.id);
    return { items: await this.presentMessages(userId, page), nextCursor };
  }

  async send(userId: string, threadId: string, input: SendDirectMessageInput) {
    const thread = await this.ownedThread(userId, threadId);
    const peer = peerOf(userId, thread);
    const { row, created } = await this.db.$transaction(async (tx) => {
      await this.people.lockPair(userId, peer, tx);
      const key = { threadId, senderId: userId, clientMessageId: input.clientMessageId };
      const existing = await this.direct.findMessage(key, tx);
      if (existing) return { row: existing, created: false };
      await this.assertCanSend(userId, peer, thread.shopId, tx);
      if (input.postId && !(await this.community.visible(input.postId, userId, tx)))
        throw AppException.notFound('Không tìm thấy bài viết đính kèm');
      const { body = '', postId, item } = input;
      const message = { ...key, body, postId, ...itemColumns(item) };
      return { row: await this.direct.createMessage(message, tx), created: true };
    });
    if (created) await this.announce([userId, peer], { threadId, messageId: row.id });
    const [message] = await this.presentMessages(userId, [row]);
    return message;
  }

  /** Tin đã lưu xong mới báo. Báo hỏng thì chỉ ghi log vì app tự tải lại khi mở cuộc trò chuyện. */
  private async announce(userIds: string[], payload: { threadId: string; messageId: string }) {
    const results = await Promise.allSettled(
      userIds.map((id) =>
        this.realtime.emitToUser(id, ServerEvent.DIRECT_MESSAGE_CREATED, payload),
      ),
    );
    if (results.some((result) => result.status === 'rejected'))
      this.logger.warn('Không phát được thông báo tin nhắn');
  }

  // ---- Ai nhắn được cho ai ----
  private async ownedThread(userId: string, id: string) {
    const thread = await this.direct.findOwnedThread(id, userId);
    if (!thread) throw missingThread();
    return thread;
  }

  /** Hỏi mua hàng thì chỉ cần gian hàng còn mở; nhắn riêng thì phải là bạn bè. */
  private async assertCanSend(
    userId: string,
    peer: string,
    shopId: string | null,
    tx: DbClient,
  ): Promise<void> {
    if (shopId) {
      // Đọc bằng `tx`, không xin thêm kết nối khi đang giữ giao dịch gửi tin.
      if (!(await this.shops.contacts([shopId], tx)).get(shopId)?.isOpen)
        throw AppException.conflict('SHOP_SUSPENDED', 'Gian hàng này đang tạm đóng');
      return;
    }
    const relations = await this.people.relations(userId, [peer], tx);
    if (relations.get(peer) !== 'FRIENDS')
      throw AppException.conflict('SOCIAL_NOT_FRIENDS', 'Chỉ bạn bè mới có thể nhắn tin');
  }

  private async recipient(
    userId: string,
    { publicId, shopId, postId }: OpenDirectThreadInput,
  ): Promise<{ peer: string; shopId: string | null }> {
    if (shopId) return { peer: await this.shopOwner(userId, shopId), shopId };
    if (postId) return this.promoter(userId, postId);
    return { peer: (await this.social.target(publicId!)).userId, shopId: null };
  }

  /** Chủ gian hàng nhắn người đăng bài có gắn món của mình; bài khác thì coi như không có. */
  private async promoter(userId: string, postId: string) {
    const missing = () => AppException.notFound('Không tìm thấy bài đang giới thiệu món của bạn');
    const post = await this.community.visible(postId, userId);
    const ref = post && refOf(post);
    if (!ref || post.authorId === userId) throw missing();
    const [item] = await this.market.owned([ref], userId);
    const shopId = item?.ownerId === userId ? await this.shops.activeShopId(userId) : null;
    if (!shopId) throw missing();
    return { peer: post.authorId, shopId };
  }

  private async shopOwner(userId: string, shopId: string) {
    const shop = (await this.shops.contacts([shopId])).get(shopId);
    if (!shop) throw AppException.notFound('Không tìm thấy gian hàng');
    if (shop.ownerId === userId)
      throw AppException.conflict('CONFLICT', 'Đây là gian hàng của bạn');
    return shop.ownerId;
  }

  // ---- Dựng dữ liệu theo lô, số truy vấn không tăng theo số dòng ----
  private async presentThreads(userId: string, id?: string): Promise<DirectThread[]> {
    const rows = await this.direct.listThreads(userId, id);
    const peers = rows.map((row) => peerOf(userId, row));
    const [people, relations, shops] = await Promise.all([
      this.people.people(peers),
      this.people.relations(userId, peers),
      this.shops.contacts(rows.flatMap((row) => row.shopId ?? [])),
    ]);
    return rows.map((row) => {
      const peer = peerOf(userId, row);
      return threadDto(row, userId, {
        person: people.get(peer)!,
        relation: relations.get(peer)!,
        shop: row.shopId ? shops.get(row.shopId) : undefined,
      });
    });
  }

  private async presentMessages(userId: string, rows: MessageRow[]): Promise<DirectMessage[]> {
    const [cards, posts] = await Promise.all([
      this.market.cards(
        rows.flatMap((row) => refOf(row) ?? []),
        userId,
      ),
      this.community.previews(
        rows.flatMap((row) => row.postId ?? []),
        userId,
      ),
    ]);
    const byRef = new Map(cards.map((card) => [itemRefKey(card.ref), card]));
    return rows.map((row) => {
      const ref = refOf(row);
      const item = ref ? (byRef.get(itemRefKey(ref)) ?? null) : null;
      const post = row.postId ? (posts.get(row.postId) ?? null) : null;
      return messageDto(row, userId, item, post);
    });
  }
}
