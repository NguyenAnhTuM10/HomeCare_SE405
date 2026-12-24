/** Repository lượt bấm giới thiệu: chỉ thêm, không sửa, để tỷ lệ hoa hồng giữ đúng như lúc bấm. */
import { Injectable } from '@nestjs/common';
import type { ItemColumns } from '../../../common/market/item-ref';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

@Injectable()
export class ReferralRepository {
  constructor(private readonly db: PrismaService) {}

  async create(data: Prisma.ReferralClickCreateManyInput) {
    await this.db.referralClick.create({ data });
  }

  /** Lượt bấm cuối cùng của người mua vào món này trong khoảng thời gian. */
  findLast(
    buyerId: string,
    item: ItemColumns,
    { from, to }: { from: Date; to: Date },
    tx: DbClient,
  ) {
    return tx.referralClick.findFirst({
      where: { buyerId, ...item, createdAt: { gte: from, lte: to } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async countByItem(referrerId: string, since: Date) {
    const rows = await this.db.referralClick.groupBy({
      by: ['productId', 'listingId'],
      where: { referrerId, createdAt: { gte: since } },
      _count: { id: true },
    });
    return rows.map(({ _count, ...item }) => ({ item, count: _count.id }));
  }

  /** Số lượt bấm của từng người giới thiệu một món, không tính chủ món. */
  async countByReferrer(item: ItemColumns, ownerId: string, since: Date) {
    const rows = await this.db.referralClick.groupBy({
      by: ['referrerId'],
      where: { ...item, referrerId: { not: ownerId }, createdAt: { gte: since } },
      _count: { id: true },
    });
    return new Map(rows.map((row) => [row.referrerId, row._count.id]));
  }
}
