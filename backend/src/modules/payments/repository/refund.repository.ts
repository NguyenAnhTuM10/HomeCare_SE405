import { Injectable } from '@nestjs/common';
import type { AdminRefundsQuery } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

@Injectable()
export class RefundRepository {
  constructor(private readonly prisma: PrismaService) {}

  // HC-127: chờ lâu nhất đứng trước; tiền mặt hoàn bằng voucher ngay nên không bao giờ nằm ở đây.
  listPending(limit: number) {
    return this.prisma.refund.findMany({
      where: { status: 'PENDING' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
      include: { payment: { select: { bookingId: true, provider: true, providerTxnNo: true } } },
    });
  }

  // HC-127: gọi dưới khóa payment để lần gửi cổng và thao tác nhận không vượt nhau.
  markGatewayRequested(id: string, gatewayRequestedAt: Date, tx: DbClient) {
    return tx.refund.update({ where: { id, status: 'PENDING' }, data: { gatewayRequestedAt } });
  }

  // Ghi hoặc xóa cả người nhận và thời điểm cùng lúc để giữ ràng buộc của DB.
  setManualClaim(id: string, claim: { adminId: string; claimedAt: Date } | null, tx: DbClient) {
    return tx.refund.update({
      where: { id, status: 'PENDING' },
      data: { manualClaimedBy: claim?.adminId ?? null, manualClaimedAt: claim?.claimedAt ?? null },
    });
  }

  findOptional(id: string, tx: DbClient) {
    return tx.refund.findUnique({ where: { id } });
  }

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

  // Khoản đang gắn với khiếu nại được ưu tiên. Tìm gộp bằng OR có thể trả về khoản cũ đã bị cổng từ chối cùng
  // khóa, làm module khiếu nại tưởng lần hoàn đang chờ đã thất bại và gỡ quyết định.
  async findDecision(
    paymentId: string,
    actorId: string,
    idempotencyKey: string,
    disputeId: string | undefined,
    tx: DbClient,
  ) {
    const held = disputeId ? await tx.refund.findUnique({ where: { disputeId } }) : null;
    return (
      held ??
      tx.refund.findUnique({
        where: { paymentId_actorId_idempotencyKey: { paymentId, actorId, idempotencyKey } },
      })
    );
  }

  /** Khoản hoàn do hệ thống lập (không có người duyệt), tìm theo khóa cố định của nó. */
  findByKey(paymentId: string, idempotencyKey: string, tx: DbClient) {
    return tx.refund.findFirst({ where: { paymentId, actorId: null, idempotencyKey } });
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
