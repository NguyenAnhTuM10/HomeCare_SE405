/**
 * Layer Repository HC-36/HC-105: truy vấn Payment và PaymentEvent qua Prisma.
 * Service cổng và tiền mặt truyền transaction để ghi trạng thái, audit và Outbox nguyên tử.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';
import { isCashAwaitingDecision } from '../domain/cash-decision';

@Injectable()
export class PaymentRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findUnique({ where: { id } });
  }

  findLatestByBooking(bookingId: string) {
    return this.prisma.payment.findFirst({
      where: { bookingId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  findSettledByBooking(bookingId: string, tx: DbClient) {
    return tx.payment.findFirst({
      where: { bookingId, status: { in: ['SUCCEEDED', 'REFUNDED'] }, paidAt: { not: null } },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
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

  // HC-106: lịch đang có khoản thu chờ xử lý (tiền mặt chờ xác nhận hoặc cổng còn hạn).
  async findBookingIdsAwaitingPayment(bookingIds: string[], now: Date): Promise<Set<string>> {
    const [cash, gateway] = await Promise.all([
      // Xét trạng thái sau khi chọn khoản mới nhất để khoản cũ không chặn báo nợ.
      this.prisma.payment.findMany({
        where: { bookingId: { in: bookingIds }, method: 'CASH' },
        distinct: ['bookingId'],
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { bookingId: true, status: true, cashDecision: true },
      }),
      this.prisma.payment.findMany({
        where: {
          bookingId: { in: bookingIds },
          method: 'GATEWAY',
          status: 'PENDING',
          expiresAt: { gt: now },
        },
        select: { bookingId: true },
      }),
    ]);
    return new Set(
      [...cash.filter(isCashAwaitingDecision), ...gateway].map((row) => row.bookingId),
    );
  }

  // PAY-6: giữ cả kết quả cuối để yêu cầu lặp trả lại quyết định đã lưu dù dùng key mới.
  findLatestCash(bookingId: string, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findFirst({
      where: { bookingId, method: 'CASH' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  create(data: Prisma.PaymentUncheckedCreateInput, tx?: DbClient) {
    return (tx ?? this.prisma).payment.create({ data });
  }

  // ADR-0003/PAY-6: đọc lại dưới row lock để IPN và xác nhận tiền mặt chỉ xét trạng thái mới nhất.
  async lockById(id: string, tx: DbClient) {
    await tx.$queryRaw`SELECT 1 FROM "payments" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return this.findById(id, tx);
  }

  update(id: string, data: Prisma.PaymentUncheckedUpdateInput, tx?: DbClient) {
    return (tx ?? this.prisma).payment.update({ where: { id }, data });
  }

  // HC-105: expiresAt của CASH là hạn tự xác nhận. Chỉ GATEWAY được hết hạn qua UPDATE này.
  expireGatewayIfDue(id: string, now: Date, tx: DbClient) {
    return tx.payment.updateMany({
      where: { id, method: 'GATEWAY', status: 'PENDING', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
  }

  // Lần gửi được ghi ngay cả khi không có payment để nối khóa ngoại.
  async recordIpn(
    provider: string,
    payload: Record<string, string>,
    signatureValid: boolean,
    tx?: DbClient,
  ) {
    const event = await (tx ?? this.prisma).paymentEvent.create({
      data: { provider, kind: 'ipn', payload, signatureValid },
      select: { id: true },
    });
    return event.id;
  }

  // Gắn khóa ngoại chỉ khi biết chắc callback hợp lệ thuộc giao dịch nào.
  async linkIpn(id: string, paymentId: string, tx?: DbClient): Promise<void> {
    await (tx ?? this.prisma).paymentEvent.update({ where: { id }, data: { paymentId } });
  }
}
