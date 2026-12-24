/** Use case hồ sơ, theo dõi, Trưng bày và lượt bấm. */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  CREATOR_MIN_FOLLOWERS,
  isCreator,
  itemRefKey,
  SHOWCASE_MAX,
  type ItemRef,
  type RecordReferralInput,
  type SocialCursorQuery,
  type SocialProfile,
  type UpdateSocialProfileInput,
} from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../common/prisma/prisma.service';
import { sanitizeJpeg, StorageService } from '../../infra/storage';
import { CommunityDirectoryService } from '../community';
import { UserDirectoryService } from '../identity';
import { MarketItemService } from '../market';
import { PeopleDirectoryService, publicName, socialImagePath } from '../people';
import { ShopCatalogService } from '../shop';
import { itemColumns, refOf } from './social-policy';
import { z } from 'zod';

export const socialPhotoLimit = 10 * 1024 * 1024;
const invalidPhoto = () => new AppException('SOCIAL_PHOTO_INVALID', 'Ảnh không hợp lệ', 400);
const unavailable = () =>
  AppException.conflict('ITEM_UNAVAILABLE', 'Món này không còn khả dụng để giới thiệu');

export async function lockPair(tx: DbClient, a: string, b: string) {
  const key = 'social:pair:' + [a, b].sort().join(':');
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export function beforeId(cursor?: string) {
  if (!cursor) return undefined;
  if (!z.uuid().safeParse(cursor).success)
    throw new AppException('VALIDATION_FAILED', 'Con trỏ phân trang không hợp lệ', 400);
  return { lt: cursor };
}

@Injectable()
export class SocialService {
  constructor(
    private readonly db: PrismaService,
    private readonly people: PeopleDirectoryService,
    private readonly storage: StorageService,
    private readonly community: CommunityDirectoryService,
    private readonly market: MarketItemService,
    private readonly users: UserDirectoryService,
    private readonly shops: ShopCatalogService,
  ) {}

  async target(publicId: string) {
    const row = await this.people.find(publicId);
    if (!row) throw AppException.notFound('Không tìm thấy trang cá nhân');
    return row;
  }

  async me(userId: string) {
    const [row] = await this.people.profiles([userId]);
    return this.profile(userId, row.publicId);
  }

  async profile(viewerId: string, publicId: string): Promise<SocialProfile> {
    const row = await this.target(publicId);
    const { userId } = row;
    const [people, relations, followerCount, followingCount, stats, shopId] = await Promise.all([
      this.people.people([userId]),
      this.people.relations(viewerId, [userId]),
      this.people.followerCount(userId),
      this.db.socialFollow.count({ where: { followerId: userId } }),
      this.community.stats(userId, viewerId),
      this.shops.activeShopId(userId),
    ]);
    return {
      ...people.get(userId)!,
      relation: relations.get(userId)!,
      bio: row.bio,
      shopId,
      coverPath: socialImagePath(publicId, 'cover', row.coverKey),
      followerCount,
      followingCount,
      isCreator: isCreator(followerCount),
      ...stats,
    };
  }

  async update(userId: string, input: UpdateSocialProfileInput) {
    for (const key of [input.avatarKey, input.coverKey]) {
      if (!key) continue;
      const file = key.split('/').at(-1)!;
      if (
        !file.endsWith('.jpg') ||
        !z.uuid().safeParse(file.slice(0, -4)).success ||
        key !== `social/${userId}/${file}` ||
        (await this.storage.head(key))?.contentType !== 'image/jpeg'
      )
        throw invalidPhoto();
    }
    const displayName =
      input.displayName === undefined ? undefined : publicName(input.displayName, true);
    const data = { ...input, displayName };
    const [profile] = await this.people.profiles([userId]);
    await this.db.socialProfile.update({ where: { userId }, data });
    return this.profile(userId, profile.publicId);
  }

  async upload(userId: string, bytes?: Buffer) {
    const jpeg = await sanitizeJpeg(bytes, socialPhotoLimit);
    if (!jpeg) throw invalidPhoto();
    const photoKey = `social/${userId}/${randomUUID()}.jpg`;
    await this.storage.putOnce(photoKey, 'image/jpeg', jpeg);
    return { photoKey };
  }

  async media(publicId: string, kind: string) {
    const row = await this.target(publicId);
    const key = kind === 'avatar' ? row.avatarKey : kind === 'cover' ? row.coverKey : null;
    if (!key) throw AppException.notFound('Không tìm thấy ảnh');
    return this.storage.read(key);
  }

  async follow(viewerId: string, publicId: string, follow: boolean) {
    const { userId } = await this.target(publicId);
    if (userId === viewerId)
      throw new AppException('VALIDATION_FAILED', 'Bạn không thể tự theo dõi', 400);
    await this.people.profiles([viewerId]);
    return this.db.$transaction(async (tx) => {
      await lockPair(tx, viewerId, userId);
      const edge = { followerId: viewerId, followingId: userId };
      if (follow) await tx.socialFollow.createMany({ data: edge, skipDuplicates: true });
      else await tx.socialFollow.deleteMany({ where: edge });
      const relations = await this.people.relations(viewerId, [userId], tx);
      return {
        relation: relations.get(userId)!,
        followerCount: await tx.socialFollow.count({ where: { followingId: userId } }),
      };
    });
  }

  async connections(
    viewerId: string,
    publicId: string,
    incoming: boolean,
    query: SocialCursorQuery,
  ) {
    const { userId } = await this.target(publicId);
    const field = incoming ? 'followerId' : 'followingId';
    const rows = await this.db.socialFollow.findMany({
      where: { [incoming ? 'followingId' : 'followerId']: userId, [field]: beforeId(query.cursor) },
      orderBy: { [field]: 'desc' },
      take: query.limit + 1,
    });
    const ids = rows.slice(0, query.limit).map((row) => row[field]);
    const [people, relations] = await Promise.all([
      this.people.people(ids),
      this.people.relations(viewerId, ids),
    ]);
    return {
      items: ids.map((id) => ({ ...people.get(id)!, relation: relations.get(id)! })),
      nextCursor: rows.length > query.limit ? ids.at(-1)! : null,
    };
  }

  async showcase(viewerId: string, query: SocialCursorQuery, publicId?: string) {
    const ownerId = publicId ? (await this.target(publicId)).userId : viewerId;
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
    const [[card], [referrerCard], locked, followers] = await Promise.all([
      this.market.cards([item], buyerId),
      this.market.cards([item], referrerId),
      this.users.isAccountLocked(referrerId),
      this.people.followerCount(referrerId),
    ]);
    // Bài của người chưa đủ theo dõi vẫn gắn món được, chỉ không phải liên kết có hoa hồng nên không ghi lượt bấm.
    if (
      !isCreator(followers) ||
      locked ||
      !card ||
      card.isMine ||
      card.availability === 'UNAVAILABLE' ||
      !card.commissionPercent ||
      !referrerCard ||
      referrerCard.isMine
    )
      return;
    const ratePercent = item.kind === 'LISTING' ? 1 : card.commissionPercent;
    await this.db.referralClick.create({
      data: { buyerId, referrerId, postId, ratePercent, ...columns },
    });
  }
}
