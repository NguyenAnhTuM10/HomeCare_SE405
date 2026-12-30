/** Service trang cá nhân và theo dõi. Trưng bày và lượt bấm giới thiệu ở ShowcaseService. */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  isCreator,
  type SocialCursorQuery,
  type SocialProfile,
  type UpdateSocialProfileInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { assertContentAllowed } from '../../../common/text/content-check';
import { sanitizeJpeg, StorageService } from '../../../infra/storage';
import { CommunityDirectoryService } from '../../community';
import { PeopleDirectoryService, publicName, socialImagePath } from '../../people';
import { ShopCatalogService } from '../../shop';
import { cursorId, pageOf } from '../domain/cursor';

export const socialPhotoLimit = 10 * 1024 * 1024;
const invalidPhoto = () => new AppException('SOCIAL_PHOTO_INVALID', 'Ảnh không hợp lệ', 400);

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
      this.people.followingCount(userId),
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
    // Tên và lời giới thiệu hiện cạnh mọi bài viết nên cũng qua bộ lọc.
    assertContentAllowed(input.displayName, input.bio);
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
    await this.people.updateProfile(userId, data);
    return this.me(userId);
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
      await this.people.lockPair(viewerId, userId, tx);
      await this.people.setFollow(viewerId, userId, follow, tx);
      const relations = await this.people.relations(viewerId, [userId], tx);
      return {
        relation: relations.get(userId)!,
        followerCount: await this.people.followerCount(userId, tx),
      };
    });
  }

  async connections(
    viewerId: string,
    publicId: string,
    incoming: boolean,
    { cursor, limit }: SocialCursorQuery,
  ) {
    const { userId } = await this.target(publicId);
    const rows = await this.people.connectionIds(userId, incoming ? 'FOLLOWERS' : 'FOLLOWING', {
      before: cursorId(cursor),
      take: limit + 1,
    });
    const { page, nextCursor } = pageOf(rows, limit, (id) => id);
    const [people, relations] = await Promise.all([
      this.people.people(page),
      this.people.relations(viewerId, page),
    ]);
    return {
      items: page.map((id) => ({ ...people.get(id)!, relation: relations.get(id)! })),
      nextCursor,
    };
  }
}
