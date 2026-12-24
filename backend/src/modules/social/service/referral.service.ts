/** Cổng chốt lượt giới thiệu cho đơn hàng. */
import { Injectable } from '@nestjs/common';
import type { ItemRef } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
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
}

@Injectable()
export class StoredReferralService extends ReferralService {
  constructor(
    private readonly users: UserDirectoryService,
    private readonly people: PeopleDirectoryService,
    private readonly db: PrismaService,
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
