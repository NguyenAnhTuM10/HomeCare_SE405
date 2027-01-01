/** Service trang cá nhân và theo dõi. Trưng bày và lượt bấm giới thiệu ở ShowcaseService. */
import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import {
  isCreator,
  ServerEvent,
  SOCIAL_FOLLOWED_EVENT,
  SOCIAL_REQUEST_ACCEPTED_EVENT,
  type SocialCursorQuery,
  type SocialFollowedEvent,
  type SocialThreadEvent,
  type SocialProfile,
  type UpdateSocialProfileInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { assertContentAllowed } from '../../../common/text/content-check';
import { sanitizeJpeg, StorageService } from '../../../infra/storage';
import { CommunityDirectoryService } from '../../community';
import { PeopleDirectoryService, publicName, socialImagePath } from '../../people';
import { RealtimeEmitter } from '../../realtime';
import { ShopCatalogService } from '../../shop';
import { cursorId, pageOf } from '../domain/cursor';
import { DirectRepository } from '../repository/direct.repository';

export const socialPhotoLimit = 10 * 1024 * 1024;
const invalidPhoto = () => new AppException('SOCIAL_PHOTO_INVALID', 'Ảnh không hợp lệ', 400);

@Injectable()
export class SocialService {
  private readonly logger = new Logger(SocialService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly people: PeopleDirectoryService,
    private readonly storage: StorageService,
    private readonly community: CommunityDirectoryService,
    private readonly shops: ShopCatalogService,
    private readonly direct: DirectRepository,
    private readonly outbox: OutboxService,
    private readonly realtime: RealtimeEmitter,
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
    if (!follow) {
      await this.people.profiles([viewerId]);
      return this.db.$transaction(async (tx) => {
        await this.people.lockPair(viewerId, userId, tx);
        await this.people.setFollow(viewerId, userId, false, tx);
        return this.followResult(viewerId, userId, tx);
      });
    }
    const follower = await this.follower(viewerId);
    const { result, acceptedThreadId } = await this.db.$transaction(async (tx) => {
      await this.people.lockPair(viewerId, userId, tx);
      const acceptedThreadId = await this.followLocked(follower, userId, tx);
      return { result: await this.followResult(viewerId, userId, tx), acceptedThreadId };
    });
    if (acceptedThreadId) await this.threadUpdated([viewerId, userId], acceptedThreadId);
    return result;
  }

  private async followResult(viewerId: string, userId: string, tx: DbClient) {
    const relations = await this.people.relations(viewerId, [userId], tx);
    return {
      relation: relations.get(userId)!,
      followerCount: await this.people.followerCount(userId, tx),
    };
  }

  /** Tên và publicId của người theo dõi, đọc trước giao dịch để không xin thêm kết nối khi đang khóa. */
  async follower(userId: string) {
    const publicId = await this.people.publicId(userId);
    const { name } = (await this.people.people([userId])).get(userId)!;
    return { userId, publicId, name };
  }

  /**
   * Theo dõi trong giao dịch đang giữ `lockPair`. Theo dõi lại người đã gửi lời mời nhắn tin là chấp nhận,
   * khi đó trả id cuộc trò chuyện để báo cho hai bên.
   */
  async followLocked(
    follower: { userId: string; publicId: string; name: string },
    followedId: string,
    tx: DbClient,
  ): Promise<string | undefined> {
    const { userId, publicId, name } = follower;
    const created = await this.people.setFollow(userId, followedId, true, tx);
    const relations = await this.people.relations(userId, [followedId], tx);
    const [userA, userB] = [userId, followedId].sort();
    const thread = await this.direct.findThread({ userA, userB, shopId: null }, tx);
    let acceptedThreadId: string | undefined;
    if (thread && relations.get(followedId) === 'FRIENDS' && thread.requestedBy) {
      if (thread.requestedBy === followedId) acceptedThreadId = thread.id;
      // Đã là bạn thì hết lời mời; sau này thôi bạn sẽ đếm lại từ đầu.
      const cleared = { requestedBy: null, requestedAt: null, declinedAt: null };
      await this.direct.setRequest(thread.id, cleared, tx);
    } else if (thread?.requestedBy === followedId && thread.declinedAt) {
      // Theo dõi người mình từng từ chối thì cuộc trò chuyện hiện lại.
      await this.direct.setRequest(thread.id, { declinedAt: null }, tx);
    }
    if (acceptedThreadId)
      await this.outbox.enqueue(tx, {
        type: SOCIAL_REQUEST_ACCEPTED_EVENT,
        aggregateType: 'direct_thread',
        aggregateId: acceptedThreadId,
        payload: {
          recipientId: followedId,
          threadId: acceptedThreadId,
          name,
        } satisfies SocialThreadEvent,
      });
    else if (created)
      await this.outbox.enqueue(tx, {
        type: SOCIAL_FOLLOWED_EVENT,
        aggregateType: 'social_follow',
        aggregateId: followedId,
        payload: { followerId: userId, followedId, publicId, name } satisfies SocialFollowedEvent,
      });
    return acceptedThreadId;
  }

  /** Báo hỏng thì chỉ ghi log vì app tự tải lại khi mở màn. */
  async threadUpdated(userIds: string[], threadId: string) {
    const results = await Promise.allSettled(
      userIds.map((id) =>
        this.realtime.emitToUser(id, ServerEvent.DIRECT_THREAD_UPDATED, { threadId }),
      ),
    );
    if (results.some((result) => result.status === 'rejected'))
      this.logger.warn('Không phát được cập nhật cuộc trò chuyện');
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
