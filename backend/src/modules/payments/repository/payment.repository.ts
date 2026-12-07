/**
 * Layer Repository HC-36: truy vấn Payment và PaymentEvent qua Prisma.
 * Các service truyền transaction hiện tại để ghi trạng thái, audit và Outbox nguyên tử.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

@Injectable()
export class PaymentRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findUnique({ where: { id } });
  }

  // CLAUDE.md quy tắc 1: chỉ lấy khóa ngoại từ Payment; BookingQueryService đảm nhiệm quyền sở hữu.
  findByReference(txnRef: string, provider: string, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findUnique({ where: { txnRef, provider } });
  }

  // ADR-0009: lần trả tiền cũ đã hết hạn không ngăn khách thử lại, kể cả khi job chưa chạy.
  findActive(bookingId: string, now: Date, tx?: DbClient) {
    return (tx ?? this.prisma).payment.findFirst({
      where: { bookingId, status: 'PENDING', expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
  }

  create(data: Prisma.PaymentUncheckedCreateInput, tx?: DbClient) {
    return (tx ?? this.prisma).payment.create({ data });
  }

  // ADR-0003: đọc lại dưới row lock để IPN không ra quyết định từ snapshot trước lúc job hết hạn ghi.
  async lockById(id: string, tx: DbClient) {
    await tx.$queryRaw`SELECT 1 FROM "payments" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return this.findById(id, tx);
  }

  update(id: string, data: Prisma.PaymentUncheckedUpdateInput, tx?: DbClient) {
    return (tx ?? this.prisma).payment.update({ where: { id }, data });
  }

  // Một UPDATE có điều kiện phân xử với IPN và các lần chạy lại của BullMQ.
  expireIfDue(id: string, now: Date, tx?: DbClient) {
    return (tx ?? this.prisma).payment.updateMany({
      where: { id, status: 'PENDING', expiresAt: { lte: now } },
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
