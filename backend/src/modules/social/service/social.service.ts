/** Use case trang cá nhân và theo dõi. Trưng bày và lượt bấm giới thiệu ở ShowcaseService. */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  isCreator,
  type SocialCursorQuery,
  type SocialProfile,
  type UpdateSocialProfileInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { sanitizeJpeg, StorageService } from '../../../infra/storage';
import { CommunityDirectoryService } from '../../community';
import { PeopleDirectoryService, publicName, socialImagePath } from '../../people';
import { ShopCatalogService } from '../../shop';
import { z } from 'zod';

export const socialPhotoLimit = 10 * 1024 * 1024;
const invalidPhoto = () => new AppException('SOCIAL_PHOTO_INVALID', 'Ảnh không hợp lệ', 400);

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
    private readonly shops: ShopCatalogService,
  ) {}

  async target(publicId: string) {
    const row = await this.people.find(publicId);
    if (!row) throw AppException.notFound('Không tìm thấy trang cá nhân');
    return row;
  }

  async me(userId: string) {
    return this.profile(userId, await this.people.publicId(userId));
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
    await this.people.forget([userId]);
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
}
