/** Nhắn tin qua REST, báo id tin mới qua socket sau khi commit. */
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
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type {
  DirectMessage as MessageRow,
  DirectThread as ThreadRow,
} from '../../../generated/prisma/client';
import { CommunityDirectoryService } from '../../community';
import { RealtimeEmitter } from '../../realtime';
import { MarketItemService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import { ShopCatalogService } from '../../shop';
import { itemColumns, refOf } from '../domain/social-policy';
import { beforeId, lockPair, SocialService } from './social.service';

const notFriends = () =>
  AppException.conflict('SOCIAL_NOT_FRIENDS', 'Chỉ bạn bè mới có thể nhắn tin');
const shopClosed = () => AppException.conflict('SHOP_SUSPENDED', 'Gian hàng này đang tạm đóng');

@Injectable()
export class DirectService {
  private readonly logger = new Logger(DirectService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly social: SocialService,
    private readonly people: PeopleDirectoryService,
    private readonly community: CommunityDirectoryService,
    private readonly market: MarketItemService,
    private readonly realtime: RealtimeEmitter,
    private readonly shops: ShopCatalogService,
  ) {}

  private membership(userId: string) {
    return { OR: [{ userA: userId }, { userB: userId }] };
  }

  private async thread(userId: string, id: string, db: DbClient = this.db) {
    const row = await db.directThread.findFirst({ where: { id, ...this.membership(userId) } });
    if (!row) throw AppException.notFound('Không tìm thấy cuộc trò chuyện');
    return row;
  }

  private other(userId: string, row: ThreadRow) {
    return row.userA === userId ? row.userB : row.userA;
  }

  /** Hỏi mua hàng thì chỉ cần gian hàng còn mở; nhắn riêng thì phải là bạn bè. */
  private async assertCanSend(
    userId: string,
    peer: string,
    shopId: string | null,
    tx: DbClient,
  ): Promise<void> {
    if (shopId) {
      if (!(await this.shops.contacts([shopId])).get(shopId)?.isOpen) throw shopClosed();
      return;
    }
    const relations = await this.people.relations(userId, [peer], tx);
    if (relations.get(peer) !== 'FRIENDS') throw notFriends();
  }

  /** Người nhận suy ra từ trang cá nhân hoặc gian hàng, app không bao giờ gửi id tài khoản. */
  async open(userId: string, input: OpenDirectThreadInput) {
    const { peer, shopId } = await this.recipient(userId, input);
    const [userA, userB] = [userId, peer].sort();
    const row = await this.db.$transaction(async (tx) => {
      await lockPair(tx, userA, userB);
      const existing = await tx.directThread.findFirst({ where: { userA, userB, shopId } });
      if (existing) return existing;
      await this.assertCanSend(userId, peer, shopId, tx);
      return tx.directThread.create({ data: { userA, userB, shopId } });
    });
    return this.detail(userId, row.id);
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

  async detail(userId: string, id: string) {
    const [item] = await this.presentThreads(userId, id);
    if (!item) throw AppException.notFound('Không tìm thấy cuộc trò chuyện');
    return item;
  }

  list(userId: string) {
    return this.presentThreads(userId);
  }

  private async presentThreads(userId: string, id?: string): Promise<DirectThread[]> {
    const rows = await this.db.directThread.findMany({
      where: { id, ...this.membership(userId) },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      include: {
        messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
        _count: { select: { messages: { where: { senderId: { not: userId }, readAt: null } } } },
      },
    });
    const ids = rows.map((row) => this.other(userId, row));
    const [people, relations, shops] = await Promise.all([
      this.people.people(ids),
      this.people.relations(userId, ids),
      this.shops.contacts(rows.flatMap((row) => row.shopId ?? [])),
    ]);
    return rows.map((row) => {
      const other = this.other(userId, row);
      const shop = row.shopId ? shops.get(row.shopId) : undefined;
      return {
        id: row.id,
        person: people.get(other)!,
        shop: shop
          ? {
              id: shop.id,
              name: shop.name,
              logoPath: shop.logoPath,
              isMine: shop.ownerId === userId,
            }
          : null,
        canSend: row.shopId ? !!shop?.isOpen : relations.get(other) === 'FRIENDS',
        lastMessage: row.messages[0]?.body ?? null,
        lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
        unread: row._count.messages,
      };
    });
  }

  async messages(userId: string, threadId: string, query: SocialCursorQuery) {
    await this.thread(userId, threadId);
    const rows = await this.db.directMessage.findMany({
      where: { threadId, id: beforeId(query.cursor) },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      items: await this.presentMessages(userId, page),
      nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
    };
  }

  async send(userId: string, threadId: string, input: SendDirectMessageInput) {
    const thread = await this.thread(userId, threadId);
    const peer = this.other(userId, thread);
    const { row, created } = await this.db.$transaction(async (tx) => {
      await lockPair(tx, userId, peer);
      const key = { threadId, senderId: userId, clientMessageId: input.clientMessageId };
      const existing = await tx.directMessage.findUnique({
        where: { threadId_senderId_clientMessageId: key },
      });
      if (existing) return { row: existing, created: false };
      await this.assertCanSend(userId, peer, thread.shopId, tx);
      if (input.postId && !(await this.community.visible(input.postId, userId, tx)))
        throw AppException.notFound('Không tìm thấy bài viết đính kèm');
      const row = await tx.directMessage.create({
        data: { ...key, body: input.body ?? '', postId: input.postId, ...itemColumns(input.item) },
      });
      await tx.directThread.update({
        where: { id: threadId },
        data: { lastMessageAt: row.createdAt },
      });
      return { row, created: true };
    });
    if (created) {
      const payload = { threadId, messageId: row.id };
      const result = await Promise.allSettled(
        [userId, peer].map((id) =>
          this.realtime.emitToUser(id, ServerEvent.DIRECT_MESSAGE_CREATED, payload),
        ),
      );
      if (result.some((r) => r.status === 'rejected'))
        this.logger.warn('Không phát được thông báo tin nhắn');
    }
    const [message] = await this.presentMessages(userId, [row]);
    return message;
  }

  async read(userId: string, threadId: string) {
    const thread = await this.thread(userId, threadId);
    await this.db.directMessage.updateMany({
      where: { threadId, senderId: this.other(userId, thread), readAt: null },
      data: { readAt: new Date() },
    });
  }

  private async presentMessages(userId: string, rows: MessageRow[]): Promise<DirectMessage[]> {
    const refs = rows.flatMap((row) => {
      const ref = refOf(row);
      return ref ? [ref] : [];
    });
    const ids = rows.flatMap((row) => (row.postId ? [row.postId] : []));
    const [cards, posts] = await Promise.all([
      this.market.cards(refs, userId),
      this.community.previews(ids, userId),
    ]);
    const byRef = new Map(cards.map((card) => [itemRefKey(card.ref), card]));
    return rows.map((row) => {
      const ref = refOf(row);
      return {
        id: row.id,
        threadId: row.threadId,
        clientMessageId: row.clientMessageId,
        isMine: row.senderId === userId,
        body: row.body,
        item: ref ? (byRef.get(itemRefKey(ref)) ?? null) : null,
        post: row.postId ? (posts.get(row.postId) ?? null) : null,
        readAt: row.readAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      };
    });
  }
}
