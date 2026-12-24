/** Cổng chốt lượt giới thiệu cho đơn hàng. */
import { Injectable } from '@nestjs/common';
import type { ItemRef, ItemPromoter } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { CommunityDirectoryService } from '../../community';
import { UserDirectoryService } from '../../identity';
import { PeopleDirectoryService } from '../../people';
import { itemColumns, refOf } from '../domain/social-policy';

const weekMs = 7 * 24 * 60 * 60 * 1000;

export abstract class ReferralService {
  abstract attribute(
    buyerId: string,
    items: { ref: ItemRef; sellerId: string }[],
    now: Date,
    tx: DbClient,
  ): Promise<{ ref: ItemRef; clickId: string; referrerId: string; ratePercent: number }[]>;

  /** Phần của mạng xã hội trong trang quản lý tiếp thị: người theo dõi, Trưng bày, lượt bấm theo món. */
  abstract summary(
    referrerId: string,
    since: Date,
  ): Promise<{
    followerCount: number;
    clicks: { ref: ItemRef; count: number }[];
    showcase: { ref: ItemRef; id: string }[];
  }>;

  /** Ai đang giới thiệu món này, tính cả người chỉ còn đơn (`soldBy`) vì bài đã gỡ. */
  abstract promoters(
    ref: ItemRef,
    ownerId: string,
    since: Date,
    soldBy: string[],
  ): Promise<
    ({ userId: string } & Pick<ItemPromoter, 'person' | 'post' | 'postCount' | 'clicks'>)[]
  >;
}

@Injectable()
export class StoredReferralService extends ReferralService {
  constructor(
    private readonly users: UserDirectoryService,
    private readonly people: PeopleDirectoryService,
    private readonly db: PrismaService,
    private readonly community: CommunityDirectoryService,
  ) {
    super();
  }

  async summary(referrerId: string, since: Date) {
    const [followerCount, clicks, showcase] = await Promise.all([
      this.people.followerCount(referrerId),
      this.db.referralClick.groupBy({
        by: ['productId', 'listingId'],
        where: { referrerId, createdAt: { gte: since } },
        _count: { id: true },
      }),
      this.db.showcaseItem.findMany({ where: { ownerId: referrerId }, orderBy: { id: 'desc' } }),
    ]);
    return {
      followerCount,
      clicks: clicks.map((row) => ({ ref: refOf(row)!, count: row._count.id })),
      showcase: showcase.map((row) => ({ ref: refOf(row)!, id: row.id })),
    };
  }

  async promoters(ref: ItemRef, ownerId: string, since: Date, soldBy: string[]) {
    const [posts, clicks] = await Promise.all([
      this.community.promoting(ref, ownerId),
      this.db.referralClick.groupBy({
        by: ['referrerId'],
        where: { ...itemColumns(ref), referrerId: { not: ownerId }, createdAt: { gte: since } },
        _count: { id: true },
      }),
    ]);
    const ids = new Set([
      ...posts.map((post) => post.authorId),
      ...clicks.map((row) => row.referrerId),
      ...soldBy,
    ]);
    const people = await this.people.people([...ids]);
    return [...ids].map((userId) => {
      const own = posts.filter((post) => post.authorId === userId);
      const [latest] = own;
      return {
        userId,
        person: people.get(userId)!,
        post: latest ? { id: latest.id, excerpt: latest.excerpt, isVideo: latest.isVideo } : null,
        postCount: own.length,
        clicks: clicks.find((row) => row.referrerId === userId)?._count.id ?? 0,
      };
    });
  }

  async attribute(
    buyerId: string,
    items: { ref: ItemRef; sellerId: string }[],
    now: Date,
    tx: DbClient,
  ) {
    const results = [];
    for (const { ref, sellerId } of items) {
      const click = await tx.referralClick.findFirst({
        where: {
          buyerId,
          ...itemColumns(ref),
          createdAt: { gte: new Date(now.getTime() - weekMs), lte: now },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (
        !click ||
        click.referrerId === buyerId ||
        click.referrerId === sellerId ||
        (await this.users.isAccountLocked(click.referrerId, tx))
      )
        continue;
      results.push({
        ref,
        clickId: click.id,
        referrerId: click.referrerId,
        ratePercent: click.ratePercent,
      });
    }
    return results;
  }
}
