import { Injectable } from '@nestjs/common';
import type { AdminRefundsQuery } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

@Injectable()
export class RefundRepository {
  constructor(private readonly prisma: PrismaService) {}

  // HC-61: danh sách khoản hoàn cho admin đối soát.
  findAdminPage(query: AdminRefundsQuery) {
    const where: Prisma.RefundWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.paymentId ? { paymentId: query.paymentId } : {}),
    };
    const skip = (query.page - 1) * query.pageSize;
    return this.prisma.$transaction([
      this.prisma.refund.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.pageSize,
      }),
      this.prisma.refund.count({ where }),
    ]);
  }
  // HC-130: dùng mốc hoàn tất để tiền hoàn đang chờ không làm giảm doanh thu trong kỳ.
  async succeededTotals(from: Date, to: Date, tx: DbClient) {
    const { _sum, _count } = await tx.refund.aggregate({
      where: { status: 'SUCCEEDED', succeededAt: { gte: from, lt: to } },
      _sum: { amount: true },
      _count: { _all: true },
    });
    return { total: _sum.amount ?? 0, count: _count._all };
  }

  findById(id: string, tx: DbClient) {
    return tx.refund.findUniqueOrThrow({ where: { id } });
  }

  findDecision(
    paymentId: string,
    actorId: string,
    idempotencyKey: string,
    disputeId: string | undefined,
    tx: DbClient,
  ) {
    return tx.refund.findFirst({
      where: {
        OR: [{ paymentId, actorId, idempotencyKey }, ...(disputeId ? [{ disputeId }] : [])],
      },
    });
  }

  async reserve(data: Prisma.RefundCreateManyInput, tx: DbClient) {
    const [refund] = await tx.refund.createManyAndReturn({ data, skipDuplicates: true });
    return refund;
  }

  async sum(paymentId: string, where: Prisma.RefundWhereInput, tx: DbClient): Promise<number> {
    const { _sum } = await tx.refund.aggregate({
      where: { ...where, paymentId },
      _sum: { amount: true },
    });
    return _sum.amount ?? 0;
  }

  // Gỡ disputeId (cột unique) để khiếu nại đó còn được hoàn lại; giá trị cũ nằm trong audit log.
  fail(id: string, tx: DbClient) {
    return tx.refund.update({
      where: { id, status: 'PENDING' },
      data: { status: 'FAILED', disputeId: null },
    });
  }

  succeed(
    id: string,
    data: { succeededAt: Date; providerRefundRef: string | null; voucherCode: string | null },
    tx: DbClient,
  ) {
    return tx.refund.update({
      where: { id, status: 'PENDING' },
      data: { ...data, status: 'SUCCEEDED' },
    });
  }
}
