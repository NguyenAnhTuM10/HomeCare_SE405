/**
 * Layer Repository HC-36/HC-105: truy vấn Payment và PaymentEvent qua Prisma.
 * Service cổng và tiền mặt truyền transaction để ghi trạng thái, audit và Outbox nguyên tử.
 */
import { Injectable } from '@nestjs/common';
import type { AdminPaymentEventsQuery, AdminPaymentsQuery } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

@Injectable()
export class PaymentRepository {
  constructor(private readonly prisma: PrismaService) {}

  // HC-130: gộp tiền lịch và trả nợ theo phương thức, giữ cả khoản thu đã hoàn tiền.
  collectedByMethod(from: Date, to: Date, tx: DbClient) {
    return tx.payment.groupBy({
      by: ['method'],
      where: { status: { in: ['SUCCEEDED', 'REFUNDED'] }, paidAt: { gte: from, lt: to } },
      _sum: { amount: true },
      _count: { _all: true },
    });
  }

  // Đếm cả callback sai chữ ký không gắn giao dịch để admin thấy đủ số lượt bị từ chối.
  countInvalidCallbacks(from: Date, to: Date, tx: DbClient) {
    return tx.paymentEvent.count({
      where: { signatureValid: false, createdAt: { gte: from, lt: to } },
    });
  }

  findById(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findUnique({ where: { id } });
  }

  // HC-98: giao dịch gần đây của các lịch thuộc đúng khách (bookingIds đã lọc theo chủ sở hữu).
  countByBookingIds(bookingIds: string[]): Promise<number> {
    return this.prisma.payment.count({ where: { bookingId: { in: bookingIds } } });
  }

  findRecentByBookingIds(bookingIds: string[], limit: number) {
    return this.prisma.payment.findMany({
      where: { bookingId: { in: bookingIds } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: {
        id: true,
        bookingId: true,
        amount: true,
        status: true,
        method: true,
        paidAt: true,
        createdAt: true,
      },
    });
  }

  // HC-61: danh sách đối soát chỉ đọc, lọc theo trạng thái và phương thức.
  findAdminPage(query: AdminPaymentsQuery) {
    const where: Prisma.PaymentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.method ? { method: query.method } : {}),
    };
    const skip = (query.page - 1) * query.pageSize;
    return this.prisma.$transaction([
      this.prisma.payment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.pageSize,
      }),
      this.prisma.payment.count({ where }),
    ]);
  }

  // HC-61: IPN sai chữ ký vẫn hiện để admin đối soát.
  findAdminEventsPage(query: AdminPaymentEventsQuery) {
    const where: Prisma.PaymentEventWhereInput = {
      ...(query.paymentId ? { paymentId: query.paymentId } : {}),
      ...(query.signatureValid !== undefined ? { signatureValid: query.signatureValid } : {}),
    };
    const skip = (query.page - 1) * query.pageSize;
    return this.prisma.$transaction([
      this.prisma.paymentEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.pageSize,
      }),
      this.prisma.paymentEvent.count({ where }),
    ]);
  }

  findLatestByBooking(bookingId: string) {
    return this.prisma.payment.findFirst({
      where: { bookingId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  findSettledByBooking(bookingId: string, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findFirst({
      where: { bookingId, status: { in: ['SUCCEEDED', 'REFUNDED'] }, paidAt: { not: null } },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    });
  }

  /** Khoản khách trả qua app cho chính lịch này; khoản trả phí hủy muộn có `debtId` nên không tính. */
  findPrepaid(bookingId: string, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findFirst({
      where: {
        bookingId,
        method: 'GATEWAY',
        debtId: null,
        status: { in: ['SUCCEEDED', 'REFUNDED'] },
        paidAt: { not: null },
      },
      orderBy: { paidAt: 'desc' },
    });
  }

  // HC-105: đối chiếu cả phương thức và provider để IPN không khóa hoặc gắn log vào tiền mặt.
  findGatewayByReference(txnRef: string, provider: string, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findUnique({
      where: { txnRef, provider, method: 'GATEWAY' },
    });
  }

  // ADR-0009: lần trả tiền cũ đã hết hạn không ngăn khách thử lại, kể cả khi job chưa chạy.
  findActiveGateway(bookingId: string, now: Date, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findFirst({
      where: { bookingId, method: 'GATEWAY', status: 'PENDING', expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
  }

  // Lượt qua cổng còn hạn của một khoản nợ: khách bấm trả lại nhiều lần vẫn dùng một phiên.
  findActiveDebtGateway(debtId: string, now: Date, tx: DbClient) {
    return tx.payment.findFirst({
      where: { debtId, method: 'GATEWAY', status: 'PENDING', expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
  }

  // HC-106: lịch có lượt qua cổng còn hạn chưa thể báo nợ.
  async findBookingIdsAwaitingPayment(bookingIds: string[], now: Date): Promise<Set<string>> {
    const rows = await this.prisma.payment.findMany({
      where: {
        bookingId: { in: bookingIds },
        status: 'PENDING',
        method: 'GATEWAY',
        expiresAt: { gt: now },
      },
      select: { bookingId: true },
    });
    return new Set(rows.map(({ bookingId }) => bookingId));
  }

  // PAY-6: chỉ dùng khoản đã thu để trả lại kết quả khi KTV gửi lại bằng key mới.
  findSucceededCash(bookingId: string, tx: DbClient) {
    return tx.payment.findFirst({
      where: { bookingId, method: 'CASH', status: 'SUCCEEDED' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  create(data: Prisma.PaymentUncheckedCreateInput, tx?: DbClient) {
    return (tx ?? this.prisma).payment.create({ data });
  }

  // ADR-0003: đọc lại dưới row lock để IPN chỉ xét trạng thái mới nhất.
  async lockById(id: string, tx: DbClient) {
    await tx.$queryRaw`SELECT 1 FROM "payments" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return this.findById(id, tx);
  }

  update(id: string, data: Prisma.PaymentUncheckedUpdateInput, tx?: DbClient) {
    return (tx ?? this.prisma).payment.update({ where: { id }, data });
  }

  // HC-105: chỉ lượt qua cổng đang chờ mới được đánh dấu hết hạn.
  expireGatewayIfDue(id: string, now: Date, tx: DbClient) {
    return tx.payment.updateMany({
      where: { id, method: 'GATEWAY', status: 'PENDING', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
  }

  // Lần gửi được ghi ngay cả khi không có payment để nối khóa ngoại.
  async recordCallback(
    kind: 'ipn' | 'return',
    provider: string,
    payload: Record<string, string>,
    signatureValid: boolean,
    tx?: DbClient,
  ) {
    const event = await (tx ?? this.prisma).paymentEvent.create({
      data: { provider, kind, payload, signatureValid },
      select: { id: true },
    });
    return event.id;
  }

  // Gắn khóa ngoại chỉ khi biết chắc callback hợp lệ thuộc giao dịch nào.
  async linkCallback(id: string, paymentId: string, tx?: DbClient): Promise<void> {
    await (tx ?? this.prisma).paymentEvent.update({ where: { id }, data: { paymentId } });
  }
  // HC-107: tất cả lượt nạp dùng chung khóa KTV khi mở phiên và khi ghi có.
  findActiveTopUp(technicianId: string, now: Date, tx: DbClient) {
    return tx.technicianTopUp.findFirst({
      where: { technicianId, status: 'PENDING', expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
  }

  createTopUp(data: Prisma.TechnicianTopUpUncheckedCreateInput, tx: DbClient) {
    return tx.technicianTopUp.create({ data });
  }

  findOwnedTopUp(id: string, technicianId: string) {
    return this.prisma.technicianTopUp.findFirst({ where: { id, technicianId } });
  }

  // ADR-0003: đọc lại sau khi chờ khóa để hai callback không cùng ghi có.
  async lockTopUp(txnRef: string, provider: string, tx: DbClient) {
    await tx.$queryRaw`SELECT 1 FROM "technician_top_ups" WHERE "txn_ref" = ${txnRef} AND "provider" = ${provider} FOR UPDATE`;
    return tx.technicianTopUp.findUnique({ where: { txnRef, provider } });
  }

  updateTopUp(id: string, data: Prisma.TechnicianTopUpUncheckedUpdateInput, tx: DbClient) {
    return tx.technicianTopUp.update({ where: { id }, data });
  }

  // HC-128: ON CONFLICT giữ nguồn và mốc đầu tiên kể cả khi IPN và return chạy đồng thời.
  recordMismatch(data: Prisma.PaymentMismatchCreateManyInput, tx: DbClient) {
    return tx.paymentMismatch.createMany({ data: [data], skipDuplicates: true });
  }

  countMismatches(from: Date, to: Date, tx: DbClient) {
    return tx.paymentMismatch.count({ where: { createdAt: { gte: from, lt: to } } });
  }

  listMismatches(limit: number) {
    return this.prisma.paymentMismatch.findMany({
      take: limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }
}
