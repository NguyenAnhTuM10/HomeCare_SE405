/**
 * Service danh bạ công khai: tên tự đặt, publicId, ảnh và quan hệ theo lô. Tách khỏi module social để chợ,
 * gian hàng và cộng đồng cùng dùng mà không import vòng.
 */
import { Injectable } from '@nestjs/common';
import { isCreator, type PublicPerson } from '@homecare/shared';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';
import { JsonCache, type CacheSpace } from '../../../infra/redis/json-cache';
import { UserDirectoryService } from '../../identity';
import { relationOf } from '../domain/people-policy';
import { personDto } from '../mapper/people.mapper';
import { PeopleRepository, type FollowSide } from '../repository/people.repository';

const PEOPLE_CACHE: CacheSpace = { name: 'people:v1', ttlSeconds: 300 };

@Injectable()
export class PeopleDirectoryService {
  constructor(
    private readonly repository: PeopleRepository,
    private readonly users: UserDirectoryService,
    private readonly cache: JsonCache,
  ) {}

  /** Hồ sơ cộng đồng theo lô; ai chưa có thì tạo. Hầu như mọi lần đọc đều đã có nên đọc trước, chỉ ghi khi thiếu. */
  async profiles(ids: string[]) {
    const userIds = [...new Set(ids)];
    if (!userIds.length) return [];
    const rows = await this.repository.findProfiles(userIds);
    if (rows.length === userIds.length) return rows;
    const known = new Set(rows.map((row) => row.userId));
    await this.repository.createProfiles(userIds.filter((userId) => !known.has(userId)));
    return this.repository.findProfiles(userIds);
  }

  find(publicId: string) {
    return this.repository.findByPublicId(publicId);
  }

  async publicId(userId: string): Promise<string> {
    const [profile] = await this.profiles([userId]);
    return profile.publicId;
  }

  async updateProfile(userId: string, data: Prisma.SocialProfileUpdateInput): Promise<void> {
    await this.profiles([userId]);
    await this.repository.updateProfile(userId, data);
    await this.forget([userId]);
  }

  lockProfile(userId: string, tx: DbClient): Promise<void> {
    return this.repository.lockProfile(userId, tx);
  }

  /** Tên và ảnh như hiện với người khác. Màn nào cũng cần mà hiếm khi đổi nên nhớ ở Redis. */
  people(ids: string[]): Promise<Map<string, PublicPerson>> {
    return this.cache.many(PEOPLE_CACHE, ids, (missing) => this.load(missing));
  }

  /** Gọi sau khi đổi tên, ảnh hoặc họ tên. */
  forget(ids: string[]): Promise<void> {
    return this.cache.forget(PEOPLE_CACHE, ids);
  }

  private async load(ids: string[]): Promise<Map<string, PublicPerson>> {
    const [profiles, names, technicians] = await Promise.all([
      this.profiles(ids),
      this.users.usersByIds(ids),
      this.users.techniciansByIds(ids).then((rows) => new Set(rows.map((row) => row.id))),
    ]);
    return new Map(
      profiles.map((row) => [
        row.userId,
        personDto(row, names.get(row.userId), technicians.has(row.userId)),
      ]),
    );
  }

  // ---- Quan hệ ----
  lockPair(a: string, b: string, tx: DbClient): Promise<void> {
    return this.repository.lockPair(a, b, tx);
  }

  setFollow(followerId: string, followingId: string, follow: boolean, tx: DbClient) {
    return follow
      ? this.repository.follow(followerId, followingId, tx)
      : this.repository.unfollow(followerId, followingId, tx);
  }

  async relations(viewerId: string, ids: string[], tx?: DbClient) {
    const edges = ids.length ? await this.repository.findEdges(viewerId, ids, tx) : [];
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

  connectionIds(userId: string, side: FollowSide, page: { before?: string; take: number }) {
    return this.repository.findConnectionIds(userId, side, page);
  }

  followingIds(userId: string): Promise<string[]> {
    return this.repository.findFollowingIds(userId);
  }

  followerCount(userId: string, tx?: DbClient): Promise<number> {
    return this.repository.countFollowers(userId, tx);
  }

  followingCount(userId: string): Promise<number> {
    return this.repository.countFollowing(userId);
  }

  /** Những ai trong danh sách là người làm nội dung, đọc theo lô để dựng bảng tin. */
  async creators(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const counts = await this.repository.countFollowersOf([...new Set(ids)]);
    return new Set([...counts].filter(([, count]) => isCreator(count)).map(([id]) => id));
  }
}
