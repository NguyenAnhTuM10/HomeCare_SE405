/** Service Trưng bày và lượt bấm giới thiệu: chỉ người làm nội dung, và server tự tìm người giới thiệu. */
import { Injectable } from '@nestjs/common';
import {
  CREATOR_MIN_FOLLOWERS,
  isCreator,
  itemRefKey,
  SHOWCASE_MAX,
  type ItemRef,
  type RecordReferralInput,
  type SocialCursorQuery,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { itemColumns, refOf } from '../../../common/market/item-ref';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CommunityDirectoryService } from '../../community';
import { UserDirectoryService } from '../../identity';
import { MarketItemService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import { cursorId, pageOf } from '../domain/cursor';
import { commissionRate } from '../domain/referral-policy';
import { ReferralRepository } from '../repository/referral.repository';
import { ShowcaseRepository } from '../repository/showcase.repository';
import { SocialService } from './social.service';

@Injectable()
export class ShowcaseService {
  constructor(
    private readonly db: PrismaService,
    private readonly showcase: ShowcaseRepository,
    private readonly referrals: ReferralRepository,
    private readonly people: PeopleDirectoryService,
    private readonly community: CommunityDirectoryService,
    private readonly market: MarketItemService,
    private readonly users: UserDirectoryService,
    private readonly social: SocialService,
  ) {}

  async list(viewerId: string, { cursor, limit }: SocialCursorQuery, publicId?: string) {
    const ownerId = publicId ? (await this.social.target(publicId)).userId : viewerId;
    const rows = await this.showcase.list(ownerId, { before: cursorId(cursor), take: limit + 1 });
    const { page, nextCursor } = pageOf(rows, limit, (row) => row.id);
    const cards = await this.market.cards(
      page.map((row) => refOf(row)!),
      viewerId,
    );
    const byRef = new Map(cards.map((card) => [itemRefKey(card.ref), card]));
    return {
      items: page.flatMap((row) => {
        const item = byRef.get(itemRefKey(refOf(row)!));
        return item ? [{ id: row.id, item, addedAt: row.createdAt.toISOString() }] : [];
      }),
      nextCursor,
    };
  }

  async add(ownerId: string, ref: ItemRef) {
    if (!isCreator(await this.people.followerCount(ownerId)))
      throw new AppException(
        'CREATOR_REQUIRED',
        `Bạn cần trên ${CREATOR_MIN_FOLLOWERS} người theo dõi để giới thiệu món và nhận hoa hồng`,
        403,
      );
    const [item] = await this.market.cards([ref], ownerId);
    if (!item || item.isMine || item.availability === 'UNAVAILABLE' || !item.commissionPercent)
      throw AppException.conflict('ITEM_UNAVAILABLE', 'Món này không còn khả dụng để giới thiệu');
    await this.people.profiles([ownerId]);
    const columns = itemColumns(ref);
    const row = await this.db.$transaction(async (tx) => {
      // Đếm rồi thêm lần lượt, nên bấm nhanh nhiều món vẫn không vượt trần.
      await this.people.lockProfile(ownerId, tx);
      const existing = await this.showcase.find(ownerId, columns, tx);
      if (existing) return existing;
      if ((await this.showcase.count(ownerId, tx)) >= SHOWCASE_MAX)
        throw AppException.conflict('SHOWCASE_FULL', 'Trưng bày đã đủ 100 món');
      return this.showcase.create(ownerId, columns, new Date(), tx);
    });
    return { id: row.id, item, addedAt: row.createdAt.toISOString() };
  }

  async remove(ownerId: string, id: string) {
    await this.showcase.remove(ownerId, id);
  }

  /** Ghi lượt bấm để tính công cho đơn sau này; lượt không đủ điều kiện thì bỏ qua, người mua không cần biết. */
  async click(buyerId: string, { item, source }: RecordReferralInput) {
    const columns = itemColumns(item);
    const { referrerId, promotedSince } = await this.referrer(buyerId, item, source);
    if (referrerId === buyerId) return;
    const [[{ card, ownerId, commissionCuts }], referrerLocked, followers] = await Promise.all([
      this.market.owned([item], buyerId),
      this.users.isAccountLocked(referrerId),
      this.people.followerCount(referrerId),
    ]);
    const ratePercent = commissionRate({
      card,
      ownerId,
      commissionCuts,
      promotedSince,
      now: new Date(),
      buyerId,
      referrerId,
      followers,
      referrerLocked,
    });
    if (ratePercent === null) return;
    const postId = source.type === 'POST' ? source.postId : null;
    await this.referrals.create({ buyerId, referrerId, postId, ratePercent, ...columns });
  }

  /** Người giới thiệu và lúc bắt đầu giới thiệu, suy ra từ bài hoặc Trưng bày thật sự đang gắn món này. */
  private async referrer(buyerId: string, item: ItemRef, source: RecordReferralInput['source']) {
    const columns = itemColumns(item);
    if (source.type === 'POST') {
      const post = await this.community.visible(source.postId, buyerId);
      if (!post || post.productId !== columns.productId || post.listingId !== columns.listingId)
        throw AppException.notFound('Không tìm thấy món gắn với bài viết');
      return { referrerId: post.authorId, promotedSince: post.createdAt };
    }
    const owner = await this.people.find(source.publicId);
    const shown = owner && (await this.showcase.find(owner.userId, columns));
    if (!shown) throw AppException.notFound('Không tìm thấy món trong Trưng bày');
    return { referrerId: owner.userId, promotedSince: shown.createdAt };
  }
}
