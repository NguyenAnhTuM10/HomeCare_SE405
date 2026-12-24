/** Use case Trưng bày và lượt bấm giới thiệu: chỉ người làm nội dung, và server tự tìm người giới thiệu. */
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
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CommunityDirectoryService } from '../../community';
import { UserDirectoryService } from '../../identity';
import { MarketItemService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import { itemColumns, refOf } from '../domain/social-policy';
import { beforeId, SocialService } from './social.service';

const unavailable = () =>
  AppException.conflict('ITEM_UNAVAILABLE', 'Món này không còn khả dụng để giới thiệu');

@Injectable()
export class ShowcaseService {
  constructor(
    private readonly db: PrismaService,
    private readonly people: PeopleDirectoryService,
    private readonly community: CommunityDirectoryService,
    private readonly market: MarketItemService,
    private readonly users: UserDirectoryService,
    private readonly social: SocialService,
  ) {}

  async list(viewerId: string, query: SocialCursorQuery, publicId?: string) {
    const ownerId = publicId ? (await this.social.target(publicId)).userId : viewerId;
    const rows = await this.db.showcaseItem.findMany({
      where: { ownerId, id: beforeId(query.cursor) },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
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
      nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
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
      throw unavailable();
    await this.people.profiles([ownerId]);
    const row = await this.db.$transaction(async (tx) => {
      // Khóa hồ sơ để đếm và thêm tuần tự giữa các API replica.
      await tx.$queryRaw`SELECT user_id FROM social_profiles WHERE user_id = ${ownerId}::uuid FOR UPDATE`;
      const where = { ownerId, ...itemColumns(ref) };
      const existing = await tx.showcaseItem.findFirst({ where });
      if (existing) return existing;
      if ((await tx.showcaseItem.count({ where: { ownerId } })) >= SHOWCASE_MAX)
        throw AppException.conflict('SHOWCASE_FULL', 'Trưng bày đã đủ 100 món');
      return tx.showcaseItem.create({ data: where });
    });
    return { id: row.id, item, addedAt: row.createdAt.toISOString() };
  }

  async remove(ownerId: string, id: string) {
    await this.db.showcaseItem.deleteMany({ where: { ownerId, id } });
  }

  async click(buyerId: string, { item, source }: RecordReferralInput) {
    const columns = itemColumns(item);
    const postId = source.type === 'POST' ? source.postId : null;
    let referrerId: string;
    if (source.type === 'POST') {
      const post = await this.community.visible(source.postId, buyerId);
      if (!post || post.productId !== columns.productId || post.listingId !== columns.listingId)
        throw AppException.notFound('Không tìm thấy món gắn với bài viết');
      referrerId = post.authorId;
    } else {
      const owner = await this.people.find(source.publicId);
      if (
        !owner ||
        !(await this.db.showcaseItem.findFirst({ where: { ownerId: owner.userId, ...columns } }))
      )
        throw AppException.notFound('Không tìm thấy món trong Trưng bày');
      referrerId = owner.userId;
    }
    if (referrerId === buyerId) return;
    const [[{ card, ownerId }], locked, followers] = await Promise.all([
      this.market.owned([item], buyerId),
      this.users.isAccountLocked(referrerId),
      this.people.followerCount(referrerId),
    ]);
    // Bài của người chưa đủ theo dõi vẫn gắn món được, chỉ không phải liên kết có hoa hồng nên không ghi lượt bấm.
    if (
      !isCreator(followers) ||
      locked ||
      ownerId === buyerId ||
      ownerId === referrerId ||
      card.availability === 'UNAVAILABLE' ||
      !card.commissionPercent
    )
      return;
    const ratePercent = item.kind === 'LISTING' ? 1 : card.commissionPercent;
    await this.db.referralClick.create({
      data: { buyerId, referrerId, postId, ratePercent, ...columns },
    });
  }
}
