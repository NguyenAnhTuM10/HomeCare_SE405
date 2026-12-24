// Ví: tiền đã về lấy từ sổ, phần chờ từ đơn và hoa hồng chưa giải ngân.
import { Injectable } from '@nestjs/common';
import type { OrderWallet } from '@homecare/shared';
import type { SellerBalance } from '../../../common/market/seller-balance';
import { PrismaService } from '../../../common/prisma/prisma.service';

@Injectable()
export class OrderWalletService implements SellerBalance {
  constructor(private readonly db: PrismaService) {}
  /** Tiền bán đã ghi có trừ phí trả hàng; âm khi người bán còn nợ. */
  async balanceOf(sellerId: string): Promise<number> {
    const [income, cost] = await Promise.all([
      this.db.orderLedgerEntry.aggregate({
        where: { ownerId: sellerId, credit: 'SELLER' },
        _sum: { amount: true },
      }),
      this.db.orderLedgerEntry.aggregate({
        where: { ownerId: sellerId, debit: 'SELLER' },
        _sum: { amount: true },
      }),
    ]);
    return (income._sum.amount ?? 0) - (cost._sum.amount ?? 0);
  }
  async read(userId: string): Promise<OrderWallet> {
    const [ledger, pending, rewards] = await this.db.$transaction(
      [
        this.db.orderLedgerEntry.findMany({
          where: { ownerId: userId, OR: [{ credit: 'SELLER' }, { debit: 'SELLER' }] },
          include: { sellerOrder: { include: { orderItems: true } } },
        }),
        this.db.sellerOrder.findMany({
          where: { sellerId: userId, status: { in: ['AWAITING_PICKUP', 'SHIPPING', 'DELIVERED'] } },
          include: { orderItems: true },
        }),
        this.db.commission.findMany({
          where: { referrerId: userId, status: { not: 'RESERVED' } },
          include: { orderItem: { select: { title: true } } },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const entries: OrderWallet['entries'] = [];
    const sales = { available: 0, pending: 0 },
      commission = { available: 0, pending: 0 };
    for (const e of ledger) {
      const cost = e.debit === 'SELLER',
        amount = cost ? -e.amount : e.amount;
      sales.available += amount;
      entries.push({
        kind: cost ? 'RETURN_COST' : 'SALE',
        amount,
        status: 'AVAILABLE',
        sellerOrderId: e.sellerOrderId,
        title: e.sellerOrder!.orderItems.map((i) => i.title).join(', '),
        createdAt: e.createdAt.toISOString(),
      });
    }
    for (const g of pending) {
      sales.pending += g.sellerNet;
      entries.push({
        kind: 'SALE',
        amount: g.sellerNet,
        status: 'PENDING',
        sellerOrderId: g.id,
        title: g.orderItems.map((i) => i.title).join(', '),
        createdAt: g.createdAt.toISOString(),
      });
    }
    for (const r of rewards) {
      if (r.status === 'RESERVED') continue;
      if (r.status === 'AVAILABLE') commission.available += r.amount;
      if (r.status === 'PENDING') commission.pending += r.amount;
      entries.push({
        kind: 'COMMISSION',
        amount: r.amount,
        status: r.status,
        sellerOrderId: null,
        title: r.orderItem.title,
        createdAt: r.createdAt.toISOString(),
      });
    }
    return {
      sales,
      commission,
      entries: entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  }
}
