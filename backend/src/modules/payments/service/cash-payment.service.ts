/**
 * Layer service HC-105: ghi nhận KTV đã thu và chốt theo phản hồi của khách hoặc hạn 24 giờ.
 * PaymentsController và CashAutoConfirmProcessor gọi chung; booking giữ quyền đổi trạng thái lịch.
 */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  paymentCashCollectedSchema,
  paymentCashConfirmedSchema,
  paymentCashDecidedSchema,
  paymentCashDisputedSchema,
  type CashPaymentResponse,
  type DecideCashInput,
  type DisputeDetail,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Payment } from '../../../generated/prisma/client';
import {
  BookingQueryService,
  BookingTransitionService,
  type BookingCashPaymentContext,
} from '../../booking';
import { CustomerDebtService } from '../../customer-debts';
import { isCashDenied } from '../domain/cash-decision';
import { toPaymentDetail } from '../mapper/payment.mapper';
import { PaymentRepository } from '../repository/payment.repository';
import { EarningService } from './earning.service';

const CASH_AUTO_CONFIRM_HOURS = 24;
const HOUR_MS = 3_600_000;
const CASH_PROVIDER = 'cash';
type CashEvent =
  | 'payment.cash_collected'
  | 'payment.cash_confirmed'
  | 'payment.cash_decided'
  | 'payment.cash_disputed';
// PAY-6: KTV chỉ là tác nhân của bước báo đã thu, không truyền được vào confirmCash.
type CashConfirmationActor = { kind: 'CUSTOMER' | 'ADMIN'; id: string } | { kind: 'SYSTEM' };
type CashAuditActor = CashConfirmationActor | { kind: 'TECHNICIAN'; id: string };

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

  // Support khóa lịch trước khi đọc lại version khiếu nại để đồng bộ với checkout và IPN.
  lockBooking(bookingId: string, tx: DbClient): Promise<BookingCashPaymentContext> {
    return this.bookings.getCashPaymentContext(bookingId, { kind: 'SYSTEM' }, tx);
  }

  // Chỉ tính khoản khách đã phủ nhận. Khoản còn trong 24 giờ xác nhận thì admin chưa có gì để kết luận,
  // không được giữ các khiếu nại khác của lịch.
  async hasPendingDecision(bookingId: string, tx?: DbClient): Promise<boolean> {
    return isCashDenied(await this.payments.findLatestCash(bookingId, tx));
  }

  // PAY-6/PAY-7: chặn ở server để khách không trả lần hai qua cổng khi khoản tiền mặt chưa ngã ngũ.
  async assertCheckoutAllowed(bookingId: string, tx: DbClient): Promise<void> {
    const cash = await this.payments.findLatestCash(bookingId, tx);
    if (cash?.status === 'PENDING') {
      throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang chờ xác nhận tiền mặt');
    }
    if (isCashDenied(cash)) {
      throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'HomeCare đang xử lý khiếu nại tiền mặt');
    }
  }

  async getMismatch(bookingId: string, tx?: DbClient): Promise<DisputeDetail['cash']> {
    // Đọc từ Payments để cả ca gộp và ca worker chưa xử lý đều thấy đúng khoản tiền.
    const cash = await this.payments.findLatestCash(bookingId, tx);
    if (!cash || (cash.status !== 'FAILED' && cash.cashDecision === null)) return null;
    return {
      paymentId: cash.id,
      amount: cash.amount,
      collectedAt: cash.createdAt.toISOString(),
      decision: cash.cashDecision,
    };
  }

  async decide(
    bookingId: string,
    paymentId: string,
    input: DecideCashInput,
    adminId: string,
    tx: DbClient,
  ): Promise<void> {
    // Giữ thứ tự booking → payment của IPN, chỉ chốt khoản bị phủ nhận còn đủ điều kiện.
    const booking = await this.lockBooking(bookingId, tx);
    const cash = await this.payments.lockById(paymentId, tx);
    if (
      !cash ||
      cash.bookingId !== bookingId ||
      cash.method !== 'CASH' ||
      cash.status !== 'FAILED' ||
      cash.cashDecision !== null
    ) {
      throw AppException.conflict(
        'DISPUTE_INVALID_TRANSITION',
        'Khoản tiền mặt không còn chờ kết luận',
      );
    }
    const technicianId = this.requirePayableTechnician(booking);
    if (await this.debts.findUnpaidService(bookingId, tx)) {
      throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang có khoản nợ dịch vụ');
    }
    if (await this.payments.findActiveGateway(bookingId, new Date(), tx)) {
      throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang thanh toán qua cổng');
    }

    const actor = { kind: 'ADMIN', id: adminId } as const;
    if (input.decision === 'PAID') {
      await this.confirmCash(cash, technicianId, actor, tx);
    } else {
      await this.payments.update(cash.id, { cashDecision: 'UNPAID' }, tx);
    }
    await this.recordCashEvent(
      'payment.cash_decided',
      paymentCashDecidedSchema.parse({
        paymentId,
        bookingId,
        customerId: booking.customerId,
        technicianId,
        amount: cash.amount,
        decision: input.decision,
      }),
      actor,
      tx,
      input.note,
    );
  }

  async collect(bookingId: string, technicianId: string): Promise<CashPaymentResponse> {
    const actor = { kind: 'TECHNICIAN', id: technicianId } as const;
    const payment = await this.prisma.$transaction(async (tx) => {
      // [QUAN TRỌNG] PAY-6: chỉ KTV đang được gán mới có thể báo thu, kiểm ngay khi khóa booking.
      const booking = await this.bookings.getCashPaymentContext(bookingId, actor, tx);
      this.requirePayableTechnician(booking);
      // HC-106: đã báo "chưa thu được" thì khách trả qua cổng; không mở lại luồng tiền mặt cho lịch này.
      if (await this.debts.findUnpaidService(bookingId, tx)) {
        throw AppException.conflict(
          'PAYMENT_NOT_ALLOWED',
          'Lịch đặt đã chuyển thành khoản nợ cần thanh toán qua cổng',
        );
      }

      // [QUAN TRỌNG] Hai key vẫn dùng một khoản chờ. Sau khi khách phủ nhận, chờ HC-63 xử lý
      // để KTV không thể báo thu lại rồi tự kích hoạt một hạn 24 giờ khác cho cùng lịch.
      const cash = await this.payments.findLatestCash(bookingId, tx);
      if (cash?.status === 'PENDING') return cash;
      if (cash) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Khoản tiền mặt đã có kết quả');
      }

      // ADR-0009 mục 2: khách đang trả qua cổng thì giữ lượt đó cho đến hạn để tránh thu hai lần.
      const now = new Date();
      if (await this.payments.findActiveGateway(bookingId, now, tx)) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang thanh toán qua cổng');
      }

      // [QUAN TRỌNG] CLAUDE.md quy tắc 2: T lấy từ booking đã chốt. Theo PAY-6, lời KTV chỉ
      // tạo PENDING. Dùng expiresAt làm hạn 24 giờ để khách có thời gian xác nhận hoặc phủ nhận.
      const created = await this.payments.create(
        {
          bookingId,
          amount: booking.total,
          method: 'CASH',
          provider: CASH_PROVIDER,
          txnRef: randomUUID(),
          createdAt: now,
          expiresAt: new Date(now.getTime() + CASH_AUTO_CONFIRM_HOURS * HOUR_MS),
        },
        tx,
      );
      await this.recordCashEvent(
        'payment.cash_collected',
        paymentCashCollectedSchema.parse({
          paymentId: created.id,
          bookingId,
          customerId: booking.customerId,
          amount: created.amount,
          autoConfirmAt: created.expiresAt.toISOString(),
        }),
        actor,
        tx,
      );
      return created;
    });
    return { paymentId: payment.id, ...toPaymentDetail(payment) };
  }

  async confirm(
    bookingId: string,
    customerId: string,
    paid: boolean,
  ): Promise<CashPaymentResponse> {
    const actor = { kind: 'CUSTOMER', id: customerId } as const;
    const payment = await this.prisma.$transaction(async (tx) => {
      // [QUAN TRỌNG] Chỉ khách đứng tên được trả lời. Khóa booking trước payment như IPN
      // để API, job 24 giờ và lệnh mở checkout phân xử theo cùng thứ tự khóa.
      const booking = await this.bookings.getCashPaymentContext(bookingId, actor, tx);
      const cash = await this.payments.findLatestCash(bookingId, tx);
      if (!cash) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt chưa có giao dịch tiền mặt');
      }
      const locked = await this.payments.lockById(cash.id, tx);
      if (!locked) throw AppException.notFound('Không tìm thấy giao dịch');

      // [QUAN TRỌNG] CLAUDE.md quy tắc 5: kết quả cuối được giữ nguyên khi người dùng
      // bấm lặp hoặc đổi câu trả lời, kể cả với key mới. Chỉ ghi một sự kiện xác nhận cho HC-77.
      if (locked.status !== 'PENDING') return locked;

      const technicianId = this.requirePayableTechnician(booking);
      return paid
        ? this.confirmCash(locked, technicianId, actor, tx)
        : this.disputeCash(locked, booking.customerId, technicianId, tx);
    });
    return { paymentId: payment.id, ...toPaymentDetail(payment) };
  }

  async autoConfirm(paymentId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // PAY-6: kiểm sớm để job lặp, job sai phương thức và job chưa tới hạn không phải giữ khóa booking.
      const candidate = await this.payments.findById(paymentId, tx);
      if (!candidate || !this.isCashDue(candidate, new Date())) return;

      const actor = { kind: 'SYSTEM' } as const;
      const booking = await this.bookings.getCashPaymentContext(candidate.bookingId, actor, tx);
      const locked = await this.payments.lockById(candidate.id, tx);
      // [QUAN TRỌNG] Đọc lại dưới cùng thứ tự khóa với IPN/API để thấy phản hồi khách vừa commit.
      if (!locked || !this.isCashDue(locked, new Date())) return;

      await this.confirmCash(locked, this.requirePayableTechnician(booking), actor, tx);
    });
  }

  private isCashDue(payment: Payment, now: Date): boolean {
    return payment.method === 'CASH' && payment.status === 'PENDING' && payment.expiresAt <= now;
  }

  private requirePayableTechnician(booking: BookingCashPaymentContext): string {
    // ADR-0009 mục 2 và luồng nghiệp vụ mục 5.6: chỉ hai bên của lịch đã xong, chưa trả mới chốt tiền.
    if (
      booking.status !== 'WORK_DONE' ||
      booking.paymentStatus !== 'UNPAID' ||
      !booking.technicianId
    ) {
      throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt chưa đủ điều kiện thanh toán');
    }
    return booking.technicianId;
  }

  private async confirmCash(
    payment: Payment,
    technicianId: string,
    actor: CashConfirmationActor,
    tx: DbClient,
  ): Promise<Payment> {
    // [QUAN TRỌNG] ADR-0009 mục 2 và CLAUDE.md quy tắc 5: tiền, booking, lịch sử, audit và
    // Transactional Outbox cùng commit. Chỉ SYSTEM được chuyển lịch sang COMPLETED và PAID.
    const paidAt = new Date();
    const confirmed = await this.payments.update(
      payment.id,
      { status: 'SUCCEEDED', paidAt, ...(actor.kind === 'ADMIN' ? { cashDecision: 'PAID' } : {}) },
      tx,
    );
    await this.transitions.transition(
      payment.bookingId,
      'COMPLETED',
      { kind: 'SYSTEM' },
      { paymentConfirmed: true },
      tx,
    );
    const payload = paymentCashConfirmedSchema.parse({
      paymentId: payment.id,
      bookingId: payment.bookingId,
      technicianId,
      amount: payment.amount,
      paidAt: paidAt.toISOString(),
    });
    await this.earnings.recordCash(payload, tx);
    await this.recordCashEvent('payment.cash_confirmed', payload, actor, tx);
    return confirmed;
  }

  private async disputeCash(
    payment: Payment,
    customerId: string,
    technicianId: string,
    tx: DbClient,
  ): Promise<Payment> {
    // PAY-6: hai bên khai lệch thì giữ WORK_DONE. Payments chỉ ghi sự kiện vì gói 3
    // sở hữu khiếu nại HC-63 và sẽ dùng paymentId để chống mở lặp khi Outbox phát lại.
    const disputed = await this.payments.update(payment.id, { status: 'FAILED' }, tx);
    await this.recordCashEvent(
      'payment.cash_disputed',
      paymentCashDisputedSchema.parse({
        paymentId: payment.id,
        bookingId: payment.bookingId,
        customerId,
        technicianId,
      }),
      { kind: 'CUSTOMER', id: customerId },
      tx,
    );
    return disputed;
  }

  private async recordCashEvent(
    type: CashEvent,
    payload: { paymentId: string; [field: string]: string | number },
    actor: CashAuditActor,
    tx: DbClient,
    note?: string,
  ): Promise<void> {
    // Transactional Outbox: ghi cùng audit để worker chỉ đọc khoản đã commit.
    // AuditLog chỉ chứa vai trò người dùng, dùng reason để nhận diện lần SYSTEM chốt sau 24 giờ.
    const actorFields =
      actor.kind === 'SYSTEM'
        ? { actorId: null, actorRole: null }
        : { actorId: actor.id, actorRole: actor.kind };
    await this.audit.record(
      {
        action: type,
        entityType: 'payment',
        entityId: payload.paymentId,
        ...actorFields,
        metadata:
          actor.kind === 'SYSTEM'
            ? { ...payload, reason: 'AUTO_CONFIRM_TIMEOUT' }
            : { ...payload, ...(note === undefined ? {} : { note }) },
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
