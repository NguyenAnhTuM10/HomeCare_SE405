/**
 * Layer service HC-36/HC-105: mở checkout qua cổng và đọc giao dịch của khách.
 * BookingQueryService cấp quyền và tổng tiền; Repository, Audit và Outbox dùng chung transaction.
 */
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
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
import type { Payment } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import { CustomerDebtService } from '../../customer-debts';
import { toPaymentDetail } from '../mapper/payment.mapper';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../provider/payment-provider';
import { PaymentRepository } from '../repository/payment.repository';
import { assertSameGateway } from '../domain/gateway-session';

const EXPIRY_MINUTES = 15;
const MINUTE_MS = 60_000;
const TXN_REF_BYTES = 12; // 24 ký tự hex hoa nằm trong giới hạn 25 ký tự của VietQR.

@Injectable()
export class PaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingQueryService,
    private readonly payments: PaymentRepository,
    private readonly debts: CustomerDebtService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly config: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async createDebtCheckout(
    debtId: string,
    customerId: string,
    ipAddr: string,
    returnTo?: 'MOBILE',
  ): Promise<CreatePaymentResponse> {
    const { payment, bookingCode } = await this.prisma.$transaction(async (tx) => {
      // Đọc theo chủ sở hữu để biết lịch nào: nợ của người khác trả 404.
      const owned = await this.debts.findOwned(debtId, customerId, tx);
      if (!owned) throw AppException.notFound('Không tìm thấy khoản nợ');
      // Khóa booking rồi mới khóa khoản nợ, sau đó đọc lại nợ dưới khóa: IPN vừa tất toán hoặc một lần
      // bấm trả khác đang mở phiên đều được thấy. Không xin khóa khách vì ở đây không đổi nợ.
      const booking = await this.bookings.getPaymentContext(owned.bookingId, customerId, tx);
      await this.debts.lock(debtId, tx);
      const debt = await this.debts.findOwned(debtId, customerId, tx);
      if (!debt || debt.status !== 'OPEN') {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Khoản nợ đã được thanh toán');
      }
      // Nợ dịch vụ chỉ thu khi lịch còn chờ trả; phí hủy muộn thì lịch đã CANCELLED nên không xét.
      const unpaidService = debt.kind === 'UNPAID_SERVICE';
      if (unpaidService && (booking.status !== 'WORK_DONE' || booking.paymentStatus === 'PAID')) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt không còn chờ thanh toán');
      }
      // Dùng lại phiên còn hạn (của khoản nợ, hoặc phiên trả tiền lịch mở trước khi thành nợ) để khách
      // không bị thu hai lần cho cùng một số tiền.
      const now = new Date();
      const active =
        (await this.payments.findActiveDebtGateway(debtId, now, tx)) ??
        (unpaidService ? await this.payments.findActiveGateway(debt.bookingId, now, tx) : null);
      if (active) {
        // HC-125: áp dụng cho cả phiên của khoản nợ lẫn phiên trả tiền lịch được dùng lại.
        assertSameGateway(active, this.provider);
        return { payment: active, bookingCode: booking.code };
      }
      // Số tiền lấy từ khoản nợ đã lưu, client không gửi được.
      const payment = await this.openGatewayPayment(
        { bookingId: debt.bookingId, debtId, amount: debt.amount, customerId, now },
        tx,
      );
      return { payment, bookingCode: booking.code };
    });
    return this.toCheckout(
      payment,
      bookingCode,
      returnTo === 'MOBILE' ? mobileDebtPaymentReturnUrl(debtId) : undefined,
      ipAddr,
    );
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

      // Khóa booking vẫn giữ: kể cả hai Idempotency-Key khác nhau chỉ có một lượt qua cổng còn hạn.
      const now = new Date();
      const active = await this.payments.findActiveGateway(bookingId, now, tx);
      if (active) {
        // HC-125: không dựng URL của cổng hiện tại cho phiên mà cổng khác đã mở.
        assertSameGateway(active, this.provider);
        return { payment: active, bookingCode: booking.code };
      }

      const payment = await this.openGatewayPayment(
        { bookingId, amount: booking.total, customerId, now },
        tx,
      );
      return { payment, bookingCode: booking.code };
    });

    return this.toCheckout(
      payment,
      bookingCode,
      returnTo === 'MOBILE' ? mobilePaymentReturnUrl(bookingId) : undefined,
      ipAddr,
    );
  }

  // Tạo một lượt qua cổng cùng audit và outbox trong transaction của người gọi. Người gọi đã khóa booking
  // và đã chắc chắn không còn phiên nào còn hạn.
  private async openGatewayPayment(
    input: { bookingId: string; debtId?: string; amount: number; customerId: string; now: Date },
    tx: DbClient,
  ) {
    const { bookingId, debtId, amount, customerId, now } = input;
    const payment = await this.payments.create(
      {
        bookingId,
        debtId,
        amount,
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
        metadata: debtId ? { ...payload, debtId } : payload,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'payment.created',
      aggregateType: 'payment',
      aggregateId: payment.id,
      payload,
    });
    return payment;
  }

  // URL có thể tạo lại từ dữ liệu đã lưu khi khách thử lại; không kéo dài hạn giao dịch.
  private toCheckout(
    payment: Payment,
    bookingCode: string,
    mobileReturnUrl: string | undefined,
    ipAddr: string,
  ): CreatePaymentResponse {
    return {
      paymentId: payment.id,
      status: payment.status,
      amount: payment.amount,
      expiresAt: payment.expiresAt.toISOString(),
      paymentUrl: this.provider.createPaymentUrl(
        { ...payment, bookingCode },
        // HC-126: VNPay chỉ quay về API HTTPS, kể cả khi app yêu cầu MOBILE.
        this.provider.name === 'mock-vnpay' && mobileReturnUrl
          ? mobileReturnUrl
          : this.config.get('VNPAY_RETURN_URL'),
        ipAddr,
      ),
    };
  }

  async getForBooking(bookingId: string, customerId: string): Promise<BookingPaymentResponse> {
    if (!(await this.bookings.isOwnedByCustomer(bookingId, customerId))) {
      throw AppException.notFound('Không tìm thấy lịch đặt');
    }
    // HC-128: lượt cũ có thể được xác nhận muộn sau khi khách đã mở lượt mới, nên ưu tiên khoản đã thu
    // (kể cả đã hoàn) rồi mới tới lượt mới nhất.
    const payment =
      (await this.payments.findSettledByBooking(bookingId)) ??
      (await this.payments.findLatestByBooking(bookingId));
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
