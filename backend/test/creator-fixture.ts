/** Cho một tài khoản đủ người theo dõi để thành người làm nội dung (market.md mục 5). */
import { randomUUID } from 'node:crypto';
import { CREATOR_MIN_FOLLOWERS } from '@homecare/shared';
import type { PrismaService } from '../src/common/prisma/prisma.service';

/** Mặc định vừa vượt ngưỡng; truyền `count` để thử đúng ngưỡng. Trả về id các tài khoản theo dõi để dọn. */
export async function addFollowers(
  db: PrismaService,
  userId: string,
  count = CREATOR_MIN_FOLLOWERS + 1,
): Promise<string[]> {
  const ids = Array.from({ length: count }, () => randomUUID());
  await db.user.createMany({
    data: ids.map((id) => ({
      id,
      email: `${id}@fan.example.org`,
      passwordHash: 'unused',
      fullName: 'Người Theo Dõi',
    })),
  });
  await db.socialFollow.createMany({
    data: ids.map((followerId) => ({ followerId, followingId: userId })),
  });
  return ids;
}
