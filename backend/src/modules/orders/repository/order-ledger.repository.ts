/** Repository sổ kép: chỉ thêm dòng, không sửa hay xóa. Số dư luôn tính lại từ sổ. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { OrderAccount, Prisma } from '../../../generated/prisma/client';

@Injectable()
export class OrderLedgerRepository {
  constructor(private readonly db: PrismaService) {}

  /** Khóa nguồn là duy nhất: ghi lại cùng một sự kiện sẽ lỗi thay vì nhân đôi tiền. */
  async save(rows: Prisma.OrderLedgerEntryCreateManyInput[], tx: DbClient) {
    await tx.orderLedgerEntry.createMany({ data: rows });
  }

  /** Có trừ nợ của một tài khoản trong sổ, lọc theo chủ nếu có. */
  async balance(account: OrderAccount, ownerId?: string, tx: DbClient = this.db) {
    const sum = async (where: Prisma.OrderLedgerEntryWhereInput) => {
      const { _sum } = await tx.orderLedgerEntry.aggregate({
        where: { ...where, ownerId },
        _sum: { amount: true },
      });
      return _sum.amount ?? 0;
    };
    const [income, expense] = await Promise.all([
      sum({ credit: account }),
      sum({ debit: account }),
    ]);
    return income - expense;
  }

  /** Quỹ dùng chung nên khóa trước khi đọc: hai đơn hỏng cùng lúc không thể cùng tiêu phần dư cuối. */
  async lockFund(tx: DbClient) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('orders.fund'))`;
    return this.balance('FUND', undefined, tx);
  }

  /** Dòng của đơn con và dòng chung của lần thu, không lấy phần riêng của đơn con khác. */
  listOfSellerOrder(sellerOrderId: string, orderId: string, tx: DbClient) {
    return tx.orderLedgerEntry.findMany({
      where: { OR: [{ sellerOrderId }, { sellerOrderId: null, payment: { orderId } }] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  listOfSeller(ownerId: string, tx: DbClient) {
    return tx.orderLedgerEntry.findMany({
      where: { ownerId, OR: [{ credit: 'SELLER' }, { debit: 'SELLER' }] },
      include: { sellerOrder: { include: { orderItems: true } } },
    });
  }
}
