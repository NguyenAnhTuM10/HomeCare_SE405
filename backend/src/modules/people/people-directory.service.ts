/**
 * Danh bạ công khai: tên tự đặt, publicId, ảnh và quan hệ theo lô. Tách khỏi module social để chợ, gian hàng và
 * cộng đồng cùng dùng mà không import vòng.
 */
import { Injectable, Module } from '@nestjs/common';
import { isCreator, type PublicPerson } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../common/prisma/prisma.service';
import { UserDirectoryModule, UserDirectoryService } from '../identity';
import { publicName, relationOf } from './people-policy';

export function socialImagePath(publicId: string, kind: 'avatar' | 'cover', key: string | null) {
  if (!key) return null;
  // `v` đổi theo ảnh để máy người xem nhớ ảnh lâu mà vẫn thấy ngay ảnh mới.
  const version = key.split('/').at(-1)!.slice(0, 8);
  return `/social/media/${publicId}/${kind}?v=${version}`;
}

@Injectable()
export class PeopleDirectoryService {
  constructor(
    private readonly db: PrismaService,
    private readonly users: UserDirectoryService,
  ) {}

  async profiles(ids: string[]) {
    const userIds = [...new Set(ids)];
    if (!userIds.length) return [];
    await this.db.socialProfile.createMany({
      data: userIds.map((userId) => ({ userId })),
      skipDuplicates: true,
    });
    return this.db.socialProfile.findMany({ where: { userId: { in: userIds } } });
  }

  async people(
    ids: string[],
    technicianIds?: ReadonlySet<string>,
  ): Promise<Map<string, PublicPerson>> {
    if (!ids.length) return new Map();
    const [profiles, names, technicians] = await Promise.all([
      this.profiles(ids),
      this.users.usersByIds(ids),
      technicianIds ??
        this.users.techniciansByIds(ids).then((rows) => new Set(rows.map((row) => row.id))),
    ]);
    return new Map(
      profiles.map((row) => {
        const isTechnician = technicians.has(row.userId);
        return [
          row.userId,
          {
            publicId: row.publicId,
            name: row.displayName
              ? publicName(row.displayName, true)
              : publicName(names.get(row.userId), isTechnician),
            avatarPath: socialImagePath(row.publicId, 'avatar', row.avatarKey),
            isTechnician,
          },
        ];
      }),
    );
  }

  async relations(viewerId: string, ids: string[], db: DbClient = this.db) {
    const edges = ids.length
      ? await db.socialFollow.findMany({
          where: {
            OR: [
              { followerId: viewerId, followingId: { in: ids } },
              { followingId: viewerId, followerId: { in: ids } },
            ],
          },
        })
      : [];
    const outgoing = new Set(
      edges.filter((e) => e.followerId === viewerId).map((e) => e.followingId),
    );
    const incoming = new Set(
      edges.filter((e) => e.followingId === viewerId).map((e) => e.followerId),
    );
    return new Map(
      ids.map((id) => [id, relationOf(id === viewerId, outgoing.has(id), incoming.has(id))]),
    );
  }

  async followingIds(viewerId: string) {
    const rows = await this.db.socialFollow.findMany({
      where: { followerId: viewerId },
      select: { followingId: true },
    });
    return rows.map((row) => row.followingId);
  }

  async followerCount(userId: string, db: DbClient = this.db): Promise<number> {
    return db.socialFollow.count({ where: { followingId: userId } });
  }

  /** Những ai trong danh sách là người làm nội dung, đọc theo lô để dựng bảng tin. */
  async creators(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.db.socialFollow.groupBy({
      by: ['followingId'],
      where: { followingId: { in: [...new Set(ids)] } },
      _count: { followerId: true },
    });
    return new Set(
      rows.filter((row) => isCreator(row._count.followerId)).map((row) => row.followingId),
    );
  }

  async publicId(userId: string): Promise<string> {
    const [profile] = await this.profiles([userId]);
    return profile.publicId;
  }

  find(publicId: string) {
    return this.db.socialProfile.findUnique({ where: { publicId } });
  }
}

@Module({
  imports: [UserDirectoryModule],
  providers: [PeopleDirectoryService],
  exports: [PeopleDirectoryService, UserDirectoryModule],
})
export class PeopleModule {}
