/**
 * Layer Repository HC-106: nơi duy nhất truy vấn bảng customer_debts.
 */
import { Injectable } from '@nestjs/common';
import type { CustomerDebtKind, Prisma } from '../../../generated/prisma/client';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

@Injectable()
export class CustomerDebtRepository {
  constructor(private readonly prisma: PrismaService) {}

  // Khóa theo khách, giữ đến hết transaction. Đặt lịch, ghi nợ và tất toán dùng chung khóa này nên
  // không thể có lịch mới lọt qua đúng lúc khoản nợ đang được ghi.
  // Thứ tự khóa toàn hệ thống: booking → payment → khách. Luôn xin khóa khách SAU CÙNG để tránh deadlock.
  async lockCustomer(customerId: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('customer-debt:' || ${customerId}::text, 0))::text`;
  }

  async hasOpen(customerId: string, tx?: DbClient): Promise<boolean> {
    const debt = await (tx ?? this.prisma).customerDebt.findFirst({
      where: { customerId, status: 'OPEN' },
      select: { id: true },
    });
    return debt !== null;
  }

  listOpen(customerId: string) {
    return this.prisma.customerDebt.findMany({
      where: { customerId, status: 'OPEN' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  // HC-130: gộp nợ còn mở trong DB để báo cáo không tải từng khoản nợ của khách.
  async openTotals(tx: DbClient) {
    const { _sum, _count } = await tx.customerDebt.aggregate({
      where: { status: 'OPEN' },
      _sum: { amount: true },
      _count: { _all: true },
    });
    return { total: _sum.amount ?? 0, count: _count._all };
  }

  // Điều kiện sở hữu nằm trong WHERE: nợ của người khác trả null để service trả 404 (chống IDOR).
  findOwned(id: string, customerId: string, tx?: DbClient) {
    return (tx ?? this.prisma).customerDebt.findFirst({ where: { id, customerId } });
  }

  findById(id: string, tx: DbClient) {
    return tx.customerDebt.findUnique({ where: { id } });
  }

  findByBookingKind(bookingId: string, kind: CustomerDebtKind, tx?: DbClient) {
    return (tx ?? this.prisma).customerDebt.findUnique({
      where: { bookingId_kind: { bookingId, kind } },
    });
  }

  findBookingIdsByKind(bookingIds: string[], kind: CustomerDebtKind) {
    return this.prisma.customerDebt.findMany({
      where: { bookingId: { in: bookingIds }, kind },
      select: { bookingId: true },
    });
  }

  // Khóa dòng khoản nợ: hai yêu cầu mở checkout cùng lúc phải xếp hàng, chỉ tạo một lượt qua cổng.
  async lockById(id: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM "customer_debts" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  create(data: Prisma.CustomerDebtUncheckedCreateInput, tx: DbClient) {
    return tx.customerDebt.create({ data });
  }

  // Điều kiện status = OPEN giúp IPN lặp không tất toán hai lần.
  markPaid(id: string, paidAt: Date, tx: DbClient) {
    return tx.customerDebt.updateMany({
      where: { id, status: 'OPEN' },
      data: { status: 'PAID', paidAt },
    });
  }
}
