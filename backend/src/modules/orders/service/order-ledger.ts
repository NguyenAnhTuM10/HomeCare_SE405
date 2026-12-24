// Sổ kép: mỗi dòng gắn cùng số tiền vào bên nợ và bên có. Khóa theo sự kiện, không bỏ qua lỗi trùng.
import type { OrderAccount, Prisma } from '../../../generated/prisma/client';
import type { DbClient } from '../../../common/prisma/prisma.service';
export class OrderLedger {
  private readonly rows: Prisma.OrderLedgerEntryCreateManyInput[] = [];
  constructor(
    private readonly paymentId: string,
    private readonly sellerOrderId: string | null,
    private readonly event: string,
  ) {}
  post(debit: OrderAccount, credit: OrderAccount, amount: number, ownerId?: string, suffix = '') {
    if (amount === 0) return;
    this.rows.push({
      paymentId: this.paymentId,
      sellerOrderId: this.sellerOrderId,
      sourceKey: [this.event, this.sellerOrderId ?? this.paymentId, debit, credit, suffix].join(
        ':',
      ),
      debit,
      credit,
      amount,
      ownerId,
    });
  }
  save(tx: DbClient) {
    return tx.orderLedgerEntry.createMany({ data: this.rows });
  }
}
// Quỹ dùng chung: hai đơn hỏng cùng lúc không thể cùng tiêu phần dư cuối.
export async function fundCoverage(tx: DbClient, cost: number) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('orders.fund'))`;
  const [income, expense] = await Promise.all([
    tx.orderLedgerEntry.aggregate({ where: { credit: 'FUND' }, _sum: { amount: true } }),
    tx.orderLedgerEntry.aggregate({ where: { debit: 'FUND' }, _sum: { amount: true } }),
  ]);
  return Math.min(cost, Math.max(0, (income._sum.amount ?? 0) - (expense._sum.amount ?? 0)));
}
