import { Injectable } from '@nestjs/common';
import type { CustomerDebtKind, Prisma } from '../../../generated/prisma/client';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

@Injectable()
export class CustomerDebtRepository {
  constructor(private readonly prisma: PrismaService) {}

  async blockedReports(bookingIds: string[], now: Date): Promise<Set<string>> {
    const [debts, pending] = await Promise.all([
      this.prisma.customerDebt.findMany({
        where: { bookingId: { in: bookingIds }, kind: 'UNPAID_SERVICE' },
        select: { bookingId: true },
      }),
      this.prisma.payment.findMany({
        where: {
          bookingId: { in: bookingIds },
          status: 'PENDING',
          OR: [{ method: 'CASH' }, { method: 'GATEWAY', expiresAt: { gt: now } }],
        },
        select: { bookingId: true },
      }),
    ]);
    return new Set([...debts, ...pending].map(({ bookingId }) => bookingId));
  }

  async lockCustomer(customerId: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('customer-debt:' || ${customerId}::text, 0))::text`;
  }

  hasOpen(customerId: string, tx?: DbClient): Promise<boolean> {
    return (tx ?? this.prisma).customerDebt
      .findFirst({
        where: { customerId, status: 'OPEN' },
        select: { id: true },
      })
      .then(Boolean);
  }

  listOpen(customerId: string) {
    return this.prisma.customerDebt.findMany({
      where: { customerId, status: 'OPEN' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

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

  async lockById(id: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM "customer_debts" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  create(data: Prisma.CustomerDebtUncheckedCreateInput, tx: DbClient) {
    return tx.customerDebt.create({ data });
  }

  markPaid(id: string, paidAt: Date, tx: DbClient) {
    return tx.customerDebt.updateMany({
      where: { id, status: 'OPEN' },
      data: { status: 'PAID', paidAt },
    });
  }

  findActiveGateway(id: string, now: Date, tx: DbClient) {
    return tx.payment.findFirst({
      where: { debtId: id, method: 'GATEWAY', status: 'PENDING', expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
  }
}
