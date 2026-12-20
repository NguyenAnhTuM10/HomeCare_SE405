/**
 * Layer service HC-105: chốt thanh toán tiền mặt khi KTV được gán xác nhận đã thu.
 * PaymentsController gọi; booking giữ quyền đổi trạng thái lịch.
 */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  paymentCashCollectedSchema,
  paymentCashConfirmedSchema,
  type CashPaymentResponse,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { BookingQueryService, BookingTransitionService } from '../../booking';
import { CustomerDebtService } from '../../customer-debts';
import { toPaymentDetail } from '../mapper/payment.mapper';
import { PaymentRepository } from '../repository/payment.repository';
import { EarningService } from './earning.service';

type CashEvent = 'payment.cash_collected' | 'payment.cash_confirmed';

@Injectable()
export class CashPaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingQueryService,
    private readonly payments: PaymentRepository,
    private readonly debts: CustomerDebtService,
    private readonly transitions: BookingTransitionService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly earnings: EarningService,
  ) {}

  async collect(bookingId: string, technicianId: string): Promise<CashPaymentResponse> {
    const payment = await this.prisma.$transaction(async (tx) => {
      // PAY-6: khóa lịch của đúng KTV trước khi đọc kết quả, để các yêu cầu đồng thời dùng cùng khoản thu.
      const booking = await this.bookings.getCashPaymentContext(bookingId, technicianId, tx);
      const settled = await this.payments.findSucceededCash(bookingId, tx);
      if (settled) return settled;

      if (booking.status !== 'WORK_DONE' || booking.paymentStatus !== 'UNPAID') {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt chưa đủ điều kiện thanh toán');
      }
      if (await this.debts.findUnpaidService(bookingId, tx)) {
        throw AppException.conflict(
          'PAYMENT_NOT_ALLOWED',
          'Lịch đặt đã chuyển thành khoản nợ cần thanh toán qua cổng',
        );
      }

      // ADR-0009: giữ lượt qua cổng còn hạn để tránh thu khách hai lần.
      const now = new Date();
      if (await this.payments.findActiveGateway(bookingId, now, tx)) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang thanh toán qua cổng');
      }

      // PAY-6: chốt lịch và ghi E − T cùng khoản thu, để thiếu bút toán thì cả giao dịch hoàn tác.
      const created = await this.payments.create(
        {
          bookingId,
          amount: booking.total,
          method: 'CASH',
          provider: 'cash',
          status: 'SUCCEEDED',
          txnRef: randomUUID(),
          createdAt: now,
          paidAt: now,
          expiresAt: now,
        },
        tx,
      );
      await this.transitions.transition(
        bookingId,
        'COMPLETED',
        { kind: 'SYSTEM' },
        { paymentConfirmed: true },
        tx,
      );

      const fields = { paymentId: created.id, bookingId, amount: created.amount };
      const confirmed = paymentCashConfirmedSchema.parse({
        ...fields,
        technicianId,
        paidAt: now.toISOString(),
      });
      await this.earnings.recordCash(confirmed, tx);
      await this.recordCashEvent('payment.cash_confirmed', confirmed, technicianId, tx);
      await this.recordCashEvent(
        'payment.cash_collected',
        paymentCashCollectedSchema.parse({ ...fields, customerId: booking.customerId }),
        technicianId,
        tx,
      );
      return created;
    });
    return { paymentId: payment.id, ...toPaymentDetail(payment) };
  }

  private async recordCashEvent(
    type: CashEvent,
    payload: { paymentId: string; [field: string]: string | number },
    technicianId: string,
    tx: DbClient,
  ): Promise<void> {
    // Ghi cùng audit để worker chỉ đọc khoản đã commit và đối chiếu được KTV xác nhận.
    await this.audit.record(
      {
        action: type,
        entityType: 'payment',
        entityId: payload.paymentId,
        actorId: technicianId,
        actorRole: 'TECHNICIAN',
        metadata: payload,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type,
      aggregateType: 'payment',
      aggregateId: payload.paymentId,
      payload,
    });
  }
}
