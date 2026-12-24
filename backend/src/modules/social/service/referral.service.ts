/** Cổng giới thiệu cho module đơn hàng: chốt người được tính công và số liệu tiếp thị. */
import { Injectable } from '@nestjs/common';
import type { ItemRef, ItemPromoter } from '@homecare/shared';
import { itemColumns, refOf } from '../../../common/market/item-ref';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { CommunityDirectoryService } from '../../community';
import { UserDirectoryService } from '../../identity';
import { PeopleDirectoryService } from '../../people';
import { attributionWindow } from '../domain/referral-policy';
import { ReferralRepository } from '../repository/referral.repository';
import { ShowcaseRepository } from '../repository/showcase.repository';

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
    /** Lúc bắt đầu giới thiệu từng món, tính cả bài viết lẫn Trưng bày. */
    promoted: { ref: ItemRef; since: Date }[];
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
    private readonly clicks: ReferralRepository,
    private readonly showcase: ShowcaseRepository,
    private readonly community: CommunityDirectoryService,
  ) {
    super();
  }

  async summary(referrerId: string, since: Date) {
    const [followerCount, clicks, showcase, posts] = await Promise.all([
      this.people.followerCount(referrerId),
      this.clicks.countByItem(referrerId, since),
      this.showcase.list(referrerId),
      this.community.promotedBy(referrerId),
    ]);
    return {
      followerCount,
      clicks: clicks.map(({ item, count }) => ({ ref: refOf(item)!, count })),
      showcase: showcase.map((row) => ({ ref: refOf(row)!, id: row.id })),
      promoted: [
        ...showcase.map((row) => ({ ref: refOf(row)!, since: row.createdAt })),
        ...posts.map(({ item, since: at }) => ({ ref: refOf(item)!, since: at })),
      ],
    };
  }

  async promoters(ref: ItemRef, ownerId: string, since: Date, soldBy: string[]) {
    const [posts, clicks] = await Promise.all([
      this.community.promoting(ref, ownerId),
      this.clicks.countByReferrer(itemColumns(ref), ownerId, since),
    ]);
    const ids = new Set([...posts.map((post) => post.authorId), ...clicks.keys(), ...soldBy]);
    const people = await this.people.people([...ids]);
    return [...ids].map((userId) => {
      const own = posts.filter((post) => post.authorId === userId);
      const [latest] = own;
      return {
        userId,
        person: people.get(userId)!,
        post: latest ? { id: latest.id, excerpt: latest.excerpt, isVideo: latest.isVideo } : null,
        postCount: own.length,
        clicks: clicks.get(userId) ?? 0,
      };
    });
  }

  /** Người bấm cuối cùng được tính công; tài khoản đã khóa hoặc tự mua hàng của mình thì không. */
  async attribute(
    buyerId: string,
    items: { ref: ItemRef; sellerId: string }[],
    now: Date,
    tx: DbClient,
  ) {
    const results = [];
    for (const { ref, sellerId } of items) {
      const click = await this.clicks.findLast(
        buyerId,
        itemColumns(ref),
        attributionWindow(now),
        tx,
      );
      if (!click || [buyerId, sellerId].includes(click.referrerId)) continue;
      const { id: clickId, referrerId, ratePercent } = click;
      if (await this.users.isAccountLocked(referrerId, tx)) continue;
      results.push({ ref, clickId, referrerId, ratePercent });
    }
    return results;
  }
}
