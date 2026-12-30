/** Service nhắn tin: người theo dõi nhau, khách với gian hàng, gian hàng với người giới thiệu. Tin mới báo qua socket. */
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  itemRefKey,
  ServerEvent,
  SOCIAL_MESSAGE_REQUEST_EVENT,
  type DirectMessage,
  type DirectThread,
  type OpenDirectThreadInput,
  type SendDirectMessageInput,
  type SocialCursorQuery,
  type SocialThreadEvent,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { itemColumns, refOf } from '../../../common/market/item-ref';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type {
  DirectMessage as MessageRow,
  DirectThread as ThreadRow,
} from '../../../generated/prisma/client';
import { CommunityDirectoryService } from '../../community';
import { MarketItemService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import { RealtimeEmitter } from '../../realtime';
import { ShopCatalogService } from '../../shop';
import { cursorId, pageOf } from '../domain/cursor';
import { contentRefusal } from '../domain/direct-cipher';
import { isHiddenFromViewer, sendRefusal, threadState } from '../domain/direct-policy';
import { messageDto, threadDto } from '../mapper/direct.mapper';
import { DirectKeyRepository } from '../repository/direct-key.repository';
import { DirectRepository } from '../repository/direct.repository';
import { SocialService } from './social.service';

type Members = { userA: string; userB: string };
const peerOf = (userId: string, { userA, userB }: Members) => (userA === userId ? userB : userA);
const missingThread = () => AppException.notFound('Không tìm thấy cuộc trò chuyện');
const staleRequest = () => AppException.conflict('CONFLICT', 'Lời mời không còn hiệu lực');
const requestOf = (userId: string, { requestedBy }: { requestedBy: string | null }) =>
  requestedBy === null ? null : requestedBy === userId ? 'MINE' : 'THEIRS';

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
    private readonly outbox: OutboxService,
    private readonly keys: DirectKeyRepository,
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
      if (shopId) await this.assertShopOpen(shopId, tx);
      else await this.assertMayOpen(userId, peer, tx);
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

  // ---- Lời mời nhắn tin ----
  /** Chấp nhận là theo dõi lại người gửi; gọi lại khi đã là bạn thì không đổi gì. */
  async accept(userId: string, threadId: string) {
    const thread = await this.ownedThread(userId, threadId);
    if (thread.shopId) throw missingThread();
    const peer = peerOf(userId, thread);
    const me = await this.social.follower(userId);
    const accepted = await this.db.$transaction(async (tx) => {
      await this.people.lockPair(userId, peer, tx);
      const relation = (await this.people.relations(userId, [peer], tx)).get(peer);
      if (relation === 'FRIENDS') return false;
      const { requestedBy } = await this.direct.getThread(threadId, tx);
      // Người gửi lời mời không tự chấp nhận được.
      if (requestedBy !== peer) throw missingThread();
      // Người gửi đã bỏ theo dõi thì theo dõi lại cũng không thành bạn.
      if (relation !== 'FOLLOWS_ME') throw staleRequest();
      await this.social.followLocked(me, peer, tx);
      return true;
    });
    if (accepted) await this.social.threadUpdated([userId, peer], threadId);
    return this.detail(userId, threadId);
  }

  /** Người gửi không được báo gì; cuộc chỉ biến khỏi danh sách của người từ chối. */
  async decline(userId: string, threadId: string) {
    const thread = await this.ownedThread(userId, threadId);
    if (thread.shopId) throw missingThread();
    const peer = peerOf(userId, thread);
    await this.db.$transaction(async (tx) => {
      await this.people.lockPair(userId, peer, tx);
      const { requestedBy, declinedAt } = await this.direct.getThread(threadId, tx);
      // Người gửi không có gì để từ chối, trả như người ngoài.
      if (requestedBy === userId) throw missingThread();
      const relation = (await this.people.relations(userId, [peer], tx)).get(peer);
      if (relation === 'FRIENDS' || relation === 'FOLLOWING') throw staleRequest();
      if (requestedBy !== peer) throw missingThread();
      if (!declinedAt) await this.direct.setRequest(threadId, { declinedAt: new Date() }, tx);
    });
  }

  async read(userId: string, threadId: string) {
    const thread = await this.ownedThread(userId, threadId);
    await this.direct.markRead(threadId, peerOf(userId, thread), new Date());
  }

  // ---- Tin nhắn ----
  async messages(userId: string, threadId: string, { cursor, limit }: SocialCursorQuery) {
    const thread = await this.ownedThread(userId, threadId);
    const rows = await this.direct.listMessages(threadId, {
      before: cursorId(cursor),
      take: limit + 1,
    });
    const { page, nextCursor } = pageOf(rows, limit, (row) => row.id);
    return { items: await this.presentMessages(userId, thread, page), nextCursor };
  }

  async send(userId: string, threadId: string, input: SendDirectMessageInput) {
    const thread = await this.ownedThread(userId, threadId);
    const peer = peerOf(userId, thread);
    const name = thread.shopId ? '' : (await this.social.follower(userId)).name;
    const { row, created, hiddenFromPeer } = await this.db.$transaction(async (tx) => {
      await this.people.lockPair(userId, peer, tx);
      const key = { threadId, senderId: userId, clientMessageId: input.clientMessageId };
      const existing = await this.direct.findMessage(key, tx);
      if (existing) return { row: existing, created: false, hiddenFromPeer: false };
      let request: { since: Date; first: boolean } | undefined;
      let hiddenFromPeer = false;
      if (thread.shopId) await this.assertShopOpen(thread.shopId, tx);
      else {
        const current = await this.direct.getThread(threadId, tx);
        const status = await this.assertMaySend(userId, peer, current, tx);
        if (status === 'REQUEST_SENT') {
          const first = current.requestedBy !== userId;
          const now = new Date();
          // Đồng hồ các máy chủ lệch nhau: tin sau không được sớm hơn mốc đầu lời mời, kẻo thoát phép đếm.
          const since = !first && current.requestedAt! > now ? current.requestedAt! : now;
          request = { since, first };
          hiddenFromPeer = !first && !!current.declinedAt;
        }
      }
      await this.assertContent(userId, peer, thread.shopId, input, tx);
      if (input.postId && !(await this.community.visible(input.postId, userId, tx)))
        throw AppException.notFound('Không tìm thấy bài viết đính kèm');
      const { body = '', postId, item, cipher } = input;
      const content = { body, cipher, postId, ...itemColumns(item) };
      const message = { ...key, ...content, createdAt: request?.since };
      const row = await this.direct.createMessage(message, tx);
      if (request?.first) await this.startRequest(row, peer, name, tx);
      return { row, created: true, hiddenFromPeer };
    });
    const listeners = hiddenFromPeer ? [userId] : [userId, peer];
    if (created) await this.announce(listeners, { threadId, messageId: row.id });
    // Đọc lại cuộc: tin vừa rồi có thể mới mở một lời mời.
    const latest = await this.ownedThread(userId, threadId);
    const [message] = await this.presentMessages(userId, latest, [row]);
    return message;
  }

  /** Tin đầu của lời mời: ghi mốc để đếm và báo người nhận đúng một lần. */
  private async startRequest(row: MessageRow, peer: string, name: string, tx: DbClient) {
    const { threadId, senderId, createdAt } = row;
    const fields = { requestedBy: senderId, requestedAt: createdAt, declinedAt: null };
    await this.direct.setRequest(threadId, fields, tx);
    await this.outbox.enqueue(tx, {
      type: SOCIAL_MESSAGE_REQUEST_EVENT,
      aggregateType: 'direct_thread',
      aggregateId: threadId,
      payload: { recipientId: peer, threadId, name } satisfies SocialThreadEvent,
    });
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

  /** Hỏi mua hàng thì chỉ cần gian hàng còn mở. */
  private async assertShopOpen(shopId: string, tx: DbClient): Promise<void> {
    // Đọc bằng `tx`, không xin thêm kết nối khi đang giữ giao dịch gửi tin.
    if (!(await this.shops.contacts([shopId], tx)).get(shopId)?.isOpen)
      throw AppException.conflict('SHOP_SUSPENDED', 'Gian hàng này đang tạm đóng');
  }

  /** Cuộc riêng mới chỉ mở được khi mình đang theo dõi người kia. */
  private async assertMayOpen(userId: string, peer: string, tx: DbClient) {
    const relation = (await this.people.relations(userId, [peer], tx)).get(peer);
    if (relation !== 'FRIENDS' && relation !== 'FOLLOWING')
      throw AppException.conflict('SOCIAL_NOT_FRIENDS', 'Hãy theo dõi trước khi nhắn tin');
  }

  private async assertMaySend(userId: string, peer: string, thread: ThreadRow, tx: DbClient) {
    const relation = (await this.people.relations(userId, [peer], tx)).get(peer)!;
    const request = requestOf(userId, thread);
    const sent =
      request === 'MINE'
        ? await this.direct.countSentSince(thread.id, userId, thread.requestedAt!, tx)
        : 0;
    const declined = !!thread.declinedAt;
    const state = threadState({ shopOpen: null, relation, request, declined, sent });
    const refusal = sendRefusal(state);
    if (refusal) throw AppException.conflict(refusal.code, refusal.message);
    return state.status;
  }

  /** Kiểm trong giao dịch gửi tin: phong bì phải đúng khóa hiện hành, đã có khóa thì không nhận chữ thường. */
  private async assertContent(
    userId: string,
    peer: string,
    shopId: string | null,
    { body, cipher }: SendDirectMessageInput,
    tx: DbClient,
  ) {
    const [mine, theirs] = shopId
      ? []
      : [await this.keys.current(userId, tx), await this.keys.current(peer, tx)];
    const refusal = contentRefusal({
      shop: !!shopId,
      hasBody: !!body,
      cipher,
      senderKeyId: mine?.keyId,
      recipientKeyId: theirs?.keyId,
    });
    if (refusal === 'SHOP_CIPHER')
      throw new AppException(
        'VALIDATION_FAILED',
        'Cuộc trò chuyện với gian hàng không dùng tin mã hóa',
        HttpStatus.BAD_REQUEST,
      );
    if (refusal === 'KEY_CHANGED')
      throw AppException.conflict('DIRECT_KEY_CHANGED', 'Mã bảo mật vừa thay đổi, hãy gửi lại');
    if (refusal === 'ENCRYPTION_REQUIRED')
      throw AppException.conflict(
        'DIRECT_ENCRYPTION_REQUIRED',
        'Cuộc này đã mã hóa đầu cuối, hãy cập nhật app rồi gửi lại',
      );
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
  /** Danh sách bỏ cuộc đã từ chối; đọc một cuộc theo `id` thì vẫn trả. */
  private async presentThreads(userId: string, id?: string): Promise<DirectThread[]> {
    const rows = await this.direct.listThreads(userId, id);
    const peers = rows.map((row) => peerOf(userId, row));
    const [people, relations, shops, sent] = await Promise.all([
      this.people.people(peers),
      this.people.relations(userId, peers),
      this.shops.contacts(rows.flatMap((row) => row.shopId ?? [])),
      this.direct.countRequestMessages(
        userId,
        rows.flatMap((row) =>
          row.requestedBy === userId ? { id: row.id, since: row.requestedAt! } : [],
        ),
      ),
    ]);
    return rows.flatMap((row) => {
      const peer = peerOf(userId, row);
      const shop = row.shopId ? shops.get(row.shopId) : undefined;
      const facts = {
        shopOpen: row.shopId ? !!shop?.isOpen : null,
        relation: relations.get(peer)!,
        request: requestOf(userId, row),
        declined: !!row.declinedAt,
        sent: sent.get(row.id) ?? 0,
      } as const;
      if (!id && isHiddenFromViewer(facts, !!row.lastMessageAt)) return [];
      const person = people.get(peer)!;
      return [threadDto(row, userId, { person, state: threadState(facts), shop })];
    });
  }

  private async presentMessages(
    userId: string,
    thread: ThreadRow,
    rows: MessageRow[],
  ): Promise<DirectMessage[]> {
    const hideReadAt = requestOf(userId, thread) === 'MINE';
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
      return messageDto(row, userId, { item, post, hideReadAt });
    });
  }
}
