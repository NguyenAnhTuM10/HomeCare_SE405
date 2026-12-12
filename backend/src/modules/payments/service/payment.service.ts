/**
 * Layer service HC-36/HC-105: mở checkout qua cổng và đọc giao dịch của khách.
 * BookingQueryService cấp quyền và tổng tiền; Repository, Audit và Outbox dùng chung transaction.
 */
import { randomBytes } from 'node:crypto';
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import {
  mobilePaymentReturnUrl,
  mobileDebtPaymentReturnUrl,
  paymentCreatedSchema,
  type BookingPaymentResponse,
  type CreatePaymentResponse,
  type PaymentDetail,
} from '@homecare/shared';
import { AppConfig } from '../../../common/config/app-config';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { BookingQueryService } from '../../booking';
import { toPaymentDetail } from '../mapper/payment.mapper';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../provider/payment-provider';
import { PaymentRepository } from '../repository/payment.repository';
import { CustomerDebtRepository } from '../repository/customer-debt.repository';

const EXPIRY_MINUTES = 15;
const MINUTE_MS = 60_000;
const TXN_REF_BYTES = 12; // 24 ký tự hex hoa nằm trong giới hạn 25 ký tự của VietQR.

@Injectable()
export class PaymentService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => BookingQueryService)) private readonly bookings: BookingQueryService,
    private readonly payments: PaymentRepository,
    private readonly debts: CustomerDebtRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly config: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async hasOverdueDebt(customerId: string, tx?: DbClient): Promise<boolean> {
    if (tx) await this.debts.lockCustomer(customerId, tx);
    return this.debts.hasOpen(customerId, tx);
  }

  async createDebtCheckout(
    debtId: string,
    customerId: string,
    ipAddr: string,
    returnTo?: 'MOBILE',
  ): Promise<CreatePaymentResponse> {
    const { payment, bookingCode } = await this.prisma.$transaction(async (tx) => {
      const owned = await this.debts.findOwned(debtId, customerId, tx);
      if (!owned) throw AppException.notFound('Không tìm thấy khoản nợ');
      const booking = await this.bookings.getPaymentContext(owned.bookingId, customerId, tx);
      await this.debts.lockById(debtId, tx);
      const debt = await this.debts.findOwned(debtId, customerId, tx);
      if (!debt || debt.status !== 'OPEN') {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Khoản nợ đã được thanh toán');
      }
      if (
        debt.kind === 'UNPAID_SERVICE' &&
        (booking.status !== 'WORK_DONE' || booking.paymentStatus === 'PAID')
      ) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt không còn chờ thanh toán');
      }
      if (
        debt.kind === 'UNPAID_SERVICE' &&
        (await this.payments.findLatestCash(debt.bookingId, tx))?.status === 'PENDING'
      ) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang chờ xác nhận tiền mặt');
      }
      const now = new Date();
      const active =
        (await this.debts.findActiveGateway(debtId, now, tx)) ??
        (debt.kind === 'UNPAID_SERVICE'
          ? await this.payments.findActiveGateway(debt.bookingId, now, tx)
          : null);
      if (active) return { payment: active, bookingCode: booking.code };
      const payment = await this.payments.create(
        {
          bookingId: debt.bookingId,
          debtId: debt.id,
          amount: debt.amount,
          method: 'GATEWAY',
          provider: this.provider.name,
          txnRef: randomBytes(TXN_REF_BYTES).toString('hex').toUpperCase(),
          createdAt: now,
          expiresAt: new Date(now.getTime() + EXPIRY_MINUTES * MINUTE_MS),
        },
        tx,
      );
      const payload = paymentCreatedSchema.parse({
        paymentId: payment.id,
        bookingId: debt.bookingId,
        amount: payment.amount,
        expiresAt: payment.expiresAt.toISOString(),
      });
      await this.audit.record(
        {
          action: 'payment.created',
          entityType: 'payment',
          entityId: payment.id,
          actorId: customerId,
          actorRole: 'CUSTOMER',
          metadata: { ...payload, debtId },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'payment.created',
        aggregateType: 'payment',
        aggregateId: payment.id,
        payload,
      });
      return { payment, bookingCode: booking.code };
    });
    return {
      paymentId: payment.id,
      status: payment.status,
      amount: payment.amount,
      expiresAt: payment.expiresAt.toISOString(),
      paymentUrl: this.provider.createPaymentUrl(
        { ...payment, bookingCode },
        returnTo === 'MOBILE'
          ? mobileDebtPaymentReturnUrl(debtId)
          : this.config.get('VNPAY_RETURN_URL'),
        ipAddr,
      ),
    };
  }

  async create(
    bookingId: string,
    customerId: string,
    ipAddr: string,
    returnTo?: 'MOBILE',
  ): Promise<CreatePaymentResponse> {
    const { payment, bookingCode } = await this.prisma.$transaction(async (tx) => {
      // [QUAN TRỌNG] PAY-7 và ADR-0009: chỉ thu tổng đã chốt của booking WORK_DONE chưa trả tiền.
      const booking = await this.bookings.getPaymentContext(bookingId, customerId, tx);
      if (
        booking.status !== 'WORK_DONE' ||
        booking.paymentStatus === 'PAID' ||
        booking.total <= 0
      ) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt chưa đủ điều kiện thanh toán');
      }

      // PAY-6: giữ một phương thức đang xử lý dưới khóa booking, kể cả khi job 24 giờ chưa chạy.
      if ((await this.payments.findLatestCash(bookingId, tx))?.status === 'PENDING') {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang chờ xác nhận tiền mặt');
      }

      // Khóa booking vẫn giữ: kể cả hai Idempotency-Key khác nhau chỉ có một lượt qua cổng còn hạn.
      const now = new Date();
      const active = await this.payments.findActiveGateway(bookingId, now, tx);
      if (active) return { payment: active, bookingCode: booking.code };

      const payment = await this.payments.create(
        {
          bookingId,
          amount: booking.total,
          method: 'GATEWAY',
          provider: this.provider.name,
          txnRef: randomBytes(TXN_REF_BYTES).toString('hex').toUpperCase(),
          createdAt: now,
          expiresAt: new Date(now.getTime() + EXPIRY_MINUTES * MINUTE_MS),
        },
        tx,
      );

      // Outbox: worker chỉ đặt job sau khi payment đã commit. Redis lỗi vẫn còn sự kiện để thử lại.
      const payload = paymentCreatedSchema.parse({
        paymentId: payment.id,
        bookingId,
        amount: payment.amount,
        expiresAt: payment.expiresAt.toISOString(),
      });
      await this.audit.record(
        {
          action: 'payment.created',
          entityType: 'payment',
          entityId: payment.id,
          actorId: customerId,
          actorRole: 'CUSTOMER',
          metadata: payload,
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'payment.created',
        aggregateType: 'payment',
        aggregateId: payment.id,
        payload,
      });
      return { payment, bookingCode: booking.code };
    });

    // URL có thể tạo lại từ dữ liệu đã lưu khi khách thử lại; không kéo dài hạn giao dịch.
    return {
      paymentId: payment.id,
      status: payment.status,
      amount: payment.amount,
      expiresAt: payment.expiresAt.toISOString(),
      paymentUrl: this.provider.createPaymentUrl(
        { ...payment, bookingCode },
        returnTo === 'MOBILE'
          ? mobilePaymentReturnUrl(bookingId)
          : this.config.get('VNPAY_RETURN_URL'),
        ipAddr,
      ),
    };
  }

  async getForBooking(bookingId: string, customerId: string): Promise<BookingPaymentResponse> {
    if (!(await this.bookings.isOwnedByCustomer(bookingId, customerId))) {
      throw AppException.notFound('Không tìm thấy lịch đặt');
    }
    const payment = await this.payments.findLatestByBooking(bookingId);
    return {
      payment: payment
        ? { paymentId: payment.id, method: payment.method, ...toPaymentDetail(payment) }
        : null,
    };
  }

  async get(id: string, customerId: string): Promise<PaymentDetail> {
    // CLAUDE.md quy tắc 1 và 3: booking xác minh chủ sở hữu; hai trường hợp đều trả 404.
    const payment = await this.payments.findById(id);
    if (!payment || !(await this.bookings.isOwnedByCustomer(payment.bookingId, customerId))) {
      throw AppException.notFound('Không tìm thấy giao dịch');
    }

    return toPaymentDetail(payment);
  }
}
