/** Cổng chốt lượt giới thiệu cho đơn hàng. */
import { Injectable } from '@nestjs/common';
import type { ItemRef } from '@homecare/shared';
import type { DbClient } from '../../common/prisma/prisma.service';
import { UserDirectoryService } from '../identity';
import { itemColumns } from './social-policy';

const weekMs = 7 * 24 * 60 * 60 * 1000;

export abstract class ReferralService {
  abstract attribute(
    buyerId: string,
    items: { ref: ItemRef; sellerId: string }[],
    now: Date,
    tx: DbClient,
  ): Promise<{ ref: ItemRef; clickId: string; referrerId: string; ratePercent: number }[]>;
}

@Injectable()
export class StoredReferralService extends ReferralService {
  constructor(private readonly users: UserDirectoryService) {
    super();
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
