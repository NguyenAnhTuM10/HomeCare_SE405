/** Repository hồ sơ cộng đồng và quan hệ theo dõi: chỗ duy nhất đọc ghi `social_profiles` và `social_follows`. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

export type FollowSide = 'FOLLOWERS' | 'FOLLOWING';

@Injectable()
export class PeopleRepository {
  constructor(private readonly db: PrismaService) {}

  // ---- Hồ sơ ----
  findProfiles(userIds: string[]) {
    return this.db.socialProfile.findMany({ where: { userId: { in: userIds } } });
  }

  findByPublicId(publicId: string) {
    return this.db.socialProfile.findUnique({ where: { publicId } });
  }

  async createProfiles(userIds: string[]) {
    await this.db.socialProfile.createMany({
      data: userIds.map((userId) => ({ userId })),
      skipDuplicates: true,
    });
  }

  async updateProfile(userId: string, data: Prisma.SocialProfileUpdateInput) {
    await this.db.socialProfile.update({ where: { userId }, data });
  }

  /** Các việc cần đếm rồi mới ghi của cùng một người chạy lần lượt giữa các máy chủ. */
  async lockProfile(userId: string, tx: DbClient) {
    await tx.$queryRaw`SELECT user_id FROM social_profiles WHERE user_id = ${userId}::uuid FOR UPDATE`;
  }

  // ---- Theo dõi ----
  /** Quan hệ của hai người đứng yên trong lúc khóa, nên không nhắn được cho người vừa hủy kết bạn. */
  async lockPair(a: string, b: string, tx: DbClient) {
    const key = 'social:pair:' + [a, b].sort().join(':');
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  /** Cả hai chiều theo dõi giữa một người và một nhóm người. */
  findEdges(userId: string, others: string[], tx: DbClient = this.db) {
    return tx.socialFollow.findMany({
      where: {
        OR: [
          { followerId: userId, followingId: { in: others } },
          { followingId: userId, followerId: { in: others } },
        ],
      },
    });
  }

  /** Trả true khi đây là lượt theo dõi mới, không phải bấm lại. */
  async follow(followerId: string, followingId: string, tx: DbClient) {
    const { count } = await tx.socialFollow.createMany({
      data: { followerId, followingId },
      skipDuplicates: true,
    });
    return count > 0;
  }

  async unfollow(followerId: string, followingId: string, tx: DbClient) {
    await tx.socialFollow.deleteMany({ where: { followerId, followingId } });
    return false;
  }

  async findFollowingIds(followerId: string) {
    const rows = await this.db.socialFollow.findMany({
      where: { followerId },
      select: { followingId: true },
    });
    return rows.map((row) => row.followingId);
  }

  /** Một trang người theo dõi hoặc đang theo dõi, xếp theo id giảm dần, bắt đầu sau `before`. */
  async findConnectionIds(
    userId: string,
    side: FollowSide,
    { before, take }: { before?: string; take: number },
  ) {
    const [mine, theirs] =
      side === 'FOLLOWERS'
        ? (['followingId', 'followerId'] as const)
        : (['followerId', 'followingId'] as const);
    const rows = await this.db.socialFollow.findMany({
      where: { [mine]: userId, [theirs]: before ? { lt: before } : undefined },
      orderBy: { [theirs]: 'desc' },
      take,
    });
    return rows.map((row) => row[theirs]);
  }

  countFollowers(userId: string, tx: DbClient = this.db) {
    return tx.socialFollow.count({ where: { followingId: userId } });
  }

  countFollowing(userId: string) {
    return this.db.socialFollow.count({ where: { followerId: userId } });
  }

  async countFollowersOf(userIds: string[]) {
    const rows = await this.db.socialFollow.groupBy({
      by: ['followingId'],
      where: { followingId: { in: userIds } },
      _count: { followerId: true },
    });
    return new Map(rows.map((row) => [row.followingId, row._count.followerId]));
  }
}
