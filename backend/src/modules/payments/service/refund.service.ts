import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  refundDecisionSchema,
  refundFailedSchema,
  refundSucceededSchema,
  pendingRefundSchema,
  type ConfirmManualRefund,
  type PendingRefund,
  type RefundResult,
  type UserRole,
} from '@homecare/shared';
import type { z } from 'zod';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { IDEMPOTENCY_KEY_REGEX } from '../../../common/http/idempotency/idempotency.interceptor';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { Prisma, type Payment, type Refund } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import { CatalogService } from '../../catalog';
import { fitsRefundLimit } from '../domain/refund.policy';
import {
  GatewayRefundRejectedError,
  PAYMENT_PROVIDER,
  type PaymentProvider,
} from '../provider/payment-provider';
import { PaymentRepository } from '../repository/payment.repository';
import { RefundRepository } from '../repository/refund.repository';
import { RefundLedgerService } from './refund-ledger.service';

export type RefundInput = z.input<typeof refundDecisionSchema> & {
  actor: { id: string; role: UserRole };
  idempotencyKey: string;
};

const REFUND_SUCCEEDED = 'refund.succeeded';
const REFUND_FAILED = 'refund.failed';
// HC-127: tiền tố phân biệt mã chuyển khoản do admin nhập với mã hoàn của cổng, DB chặn trùng theo tiền tố này.
const MANUAL_PREFIX = 'manual:';
// Lời gọi cổng chờ tối đa 10 giây; chưa qua mốc này thì cổng còn có thể trả lời.
const MANUAL_MIN_AGE_MS = 60_000;
const PENDING_LIST_LIMIT = 100;

const rejectedByGateway = () =>
  AppException.conflict('REFUND_NOT_ALLOWED', 'Cổng thanh toán từ chối khoản hoàn này');

@Injectable()
export class RefundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingQueryService,
    private readonly catalog: CatalogService,
    private readonly payments: PaymentRepository,
    private readonly refunds: RefundRepository,
    private readonly ledger: RefundLedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async refund({ actor, idempotencyKey, ...input }: RefundInput): Promise<RefundResult> {
    if (actor.role !== 'ADMIN') throw AppException.forbidden();
    if (!IDEMPOTENCY_KEY_REGEX.test(idempotencyKey)) {
      throw new AppException(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Khóa hoàn tiền không hợp lệ',
        HttpStatus.BAD_REQUEST,
      );
    }
    const parsed = refundDecisionSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppException(
        'VALIDATION_FAILED',
        'Dữ liệu yêu cầu hoàn tiền không hợp lệ',
        HttpStatus.BAD_REQUEST,
      );
    }
    const decision = {
      ...parsed.data,
      disputeId: parsed.data.disputeId?.toLowerCase(),
      recoverTechnician: parsed.data.recoverTechnician ?? true,
    };

    const { payment, refund } = await this.prisma.$transaction(async (tx) => {
      // Khóa booking trước payment như IPN/tiền mặt. Khoản PENDING vẫn chiếm hạn mức qua các replica.
      const booking = await this.bookings.getWorkflowContext(decision.bookingId, tx);
      const candidate = await this.payments.findSettledByBooking(booking.bookingId, tx);
      const payment = candidate && (await this.payments.lockById(candidate.id, tx));
      if (!payment)
        throw AppException.conflict(
          'REFUND_NOT_ALLOWED',
          'Lịch đặt chưa có khoản thanh toán đã thu',
        );

      let refund = await this.reserveDecision(payment, decision, actor.id, idempotencyKey, tx);
      if (payment.method === 'CASH' && refund.status === 'PENDING') {
        refund = await this.complete(payment, refund, booking.customerId, null, tx);
      }
      return { payment, refund };
    });

    if (refund.succeededAt) return this.result(payment, refund, refund.succeededAt);
    // HC-127: khoản đang PENDING có thể đã gửi sang cổng cũ trước khi đổi VNPAY_PROVIDER. Hỏi nhầm cổng sẽ nhận
    // "không có giao dịch" rồi đóng khoản và nhả hạn mức, nên giữ PENDING đến khi đúng cổng chạy lại.
    if (payment.provider !== this.provider.name) {
      throw new AppException(
        'DEPENDENCY_UNAVAILABLE',
        'Khoản hoàn thuộc cổng thanh toán khác, chưa thể xác nhận kết quả',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    // Giải phóng transaction trước khi gọi cổng. Mã hoàn đã commit cho phép thử lại sau timeout hoặc rollback.
    let providerRefundRef: string;
    try {
      providerRefundRef = await this.provider.refund({
        refundId: refund.id,
        txnRef: payment.txnRef,
        providerTxnNo: payment.providerTxnNo!,
        amount: refund.amount,
        paidAmount: payment.amount,
        transactionDate: payment.createdAt,
        createBy: actor.id,
      });
    } catch (error) {
      // Lỗi khác (timeout, mất mạng) chưa biết cổng đã hoàn hay chưa: ném tiếp, khoản giữ PENDING.
      if (!(error instanceof GatewayRefundRejectedError)) throw error;
      await this.fail(payment, refund.id);
      throw rejectedByGateway();
    }
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.bookings.getWorkflowContext(payment.bookingId, tx);
      const locked = await this.payments.lockById(payment.id, tx);
      if (!locked) throw AppException.notFound('Không tìm thấy giao dịch');
      const current = await this.refunds.findById(refund.id, tx);
      const result = current.succeededAt
        ? current
        : await this.complete(locked, current, booking.customerId, providerRefundRef, tx);
      return this.result(locked, result, result.succeededAt!);
    });
  }

  async listPending(): Promise<PendingRefund[]> {
    const rows = await this.refunds.listPending(PENDING_LIST_LIMIT);
    return rows.map(({ id, paymentId, amount, reason, createdAt, payment }) =>
      pendingRefundSchema.parse({
        refundId: id,
        paymentId,
        bookingId: payment.bookingId,
        amount,
        reason,
        provider: payment.provider,
        providerTransactionNo: payment.providerTxnNo,
        createdAt: createdAt.toISOString(),
      }),
    );
  }

  // HC-127: cổng không bao giờ xác nhận thì admin chuyển khoản trả khách rồi đóng khoản hoàn bằng mã chuyển khoản.
  // Đi qua cùng complete() với cổng nên sổ cái, trạng thái payment và sự kiện không khác nhau. Không gọi cổng.
  async confirmManually(
    id: string,
    { reference, note }: ConfirmManualRefund,
    adminId: string,
  ): Promise<RefundResult> {
    const manualRef = MANUAL_PREFIX + reference;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const found = await this.refunds.findOptional(id, tx);
        const target = found && (await this.payments.findById(found.paymentId, tx));
        if (!target) throw AppException.notFound('Không tìm thấy khoản hoàn');
        // Cùng thứ tự khóa booking rồi payment với luồng hoàn qua cổng, sau đó đọc lại khoản hoàn dưới khóa.
        const booking = await this.bookings.getWorkflowContext(target.bookingId, tx);
        const payment = await this.payments.lockById(target.id, tx);
        const refund = await this.refunds.findById(id, tx);
        if (!payment) throw AppException.notFound('Không tìm thấy khoản hoàn');
        if (refund.succeededAt && refund.providerRefundRef === manualRef) {
          return this.result(payment, refund, refund.succeededAt);
        }
        if (refund.status !== 'PENDING' || payment.method !== 'GATEWAY') {
          throw AppException.conflict('REFUND_NOT_ALLOWED', 'Khoản hoàn không còn chờ xác nhận');
        }
        if (Date.now() - refund.createdAt.getTime() < MANUAL_MIN_AGE_MS) {
          throw AppException.conflict('CONFLICT', 'Cổng còn có thể trả lời, thử lại sau một phút');
        }
        const succeeded = await this.complete(payment, refund, booking.customerId, manualRef, tx);
        // Người xác nhận có thể khác người yêu cầu hoàn nên ghi riêng, kèm mã chuyển khoản để đối chiếu.
        await this.audit.record(
          {
            action: 'refund.manually_confirmed',
            entityType: 'refund',
            entityId: id,
            actorId: adminId,
            actorRole: 'ADMIN',
            metadata: { paymentId: payment.id, amount: refund.amount, reference, note },
          },
          tx,
        );
        return this.result(payment, succeeded, succeeded.succeededAt!);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw AppException.conflict('CONFLICT', 'Mã chuyển khoản đã dùng cho khoản hoàn khác');
      }
      throw error;
    }
  }

  // Đóng khoản hoàn bị cổng từ chối. Trạng thái, audit và outbox cùng transaction; khóa booking
  // rồi payment theo đúng thứ tự của luồng thành công để hai replica không deadlock.
  private fail(payment: Payment, refundId: string): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      await this.bookings.getWorkflowContext(payment.bookingId, tx);
      await this.payments.lockById(payment.id, tx);
      const current = await this.refunds.findById(refundId, tx);
      // Một request song song đã đóng khoản này thì không ghi audit/sự kiện lần hai.
      if (current.status !== 'PENDING') return;
      await this.refunds.fail(current.id, tx);
      const payload = refundFailedSchema.parse({
        refundId: current.id,
        paymentId: payment.id,
        bookingId: payment.bookingId,
        amount: current.amount,
        disputeId: current.disputeId,
      });
      await this.audit.record(
        {
          action: REFUND_FAILED,
          entityType: 'refund',
          entityId: current.id,
          actorId: current.actorId,
          actorRole: 'ADMIN',
          metadata: { ...payload, reason: current.reason },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: REFUND_FAILED,
        aggregateType: 'refund',
        aggregateId: current.id,
        payload,
      });
    });
  }

  private async reserveDecision(
    payment: Payment,
    decision: z.output<typeof refundDecisionSchema> & { recoverTechnician: boolean },
    actorId: string,
    idempotencyKey: string,
    tx: DbClient,
  ): Promise<Refund> {
    const findDecision = () =>
      this.refunds.findDecision(payment.id, actorId, idempotencyKey, decision.disputeId, tx);
    let refund = await findDecision();
    // Gửi lại đúng khóa của khoản đã bị cổng từ chối: trả lại kết quả cũ, không gọi cổng nữa.
    // Muốn thử lại thì admin tạo quyết định mới với Idempotency-Key mới.
    if (refund?.paymentId === payment.id && refund.status === 'FAILED') throw rejectedByGateway();
    if (!refund) {
      const reserved = await this.refunds.sum(
        payment.id,
        { status: { in: ['PENDING', 'SUCCEEDED'] } },
        tx,
      );
      if (
        !fitsRefundLimit(decision.amount, payment.amount, reserved) ||
        payment.status === 'REFUNDED'
      ) {
        throw AppException.conflict(
          'REFUND_AMOUNT_EXCEEDED',
          'Số tiền hoàn vượt phần còn lại đã thanh toán',
        );
      }
      if (
        payment.method === 'GATEWAY' &&
        (payment.provider !== this.provider.name || !payment.providerTxnNo)
      ) {
        throw AppException.conflict(
          'REFUND_NOT_ALLOWED',
          'Giao dịch cổng thiếu thông tin đối soát',
        );
      }
      refund =
        (await this.refunds.reserve(
          {
            paymentId: payment.id,
            actorId: actorId,
            idempotencyKey,
            disputeId: decision.disputeId,
            amount: decision.amount,
            reason: decision.reason,
            recoverTechnician: decision.recoverTechnician,
          },
          tx,
        )) ?? (await findDecision());
      if (refund?.paymentId === payment.id && refund.status === 'PENDING') {
        await this.audit.record(
          {
            action: 'refund.requested',
            entityType: 'refund',
            entityId: refund.id,
            actorId: actorId,
            actorRole: 'ADMIN',
            metadata: {
              paymentId: payment.id,
              bookingId: payment.bookingId,
              amount: decision.amount,
              reason: decision.reason,
            },
          },
          tx,
        );
      }
    }
    if (
      !refund ||
      refund.paymentId !== payment.id ||
      refund.amount !== decision.amount ||
      refund.reason !== decision.reason ||
      refund.recoverTechnician !== decision.recoverTechnician ||
      refund.disputeId !== (decision.disputeId ?? null)
    ) {
      throw AppException.conflict(
        'IDEMPOTENCY_KEY_REUSED',
        'Khóa hoặc quyết định khiếu nại đã được dùng cho khoản hoàn khác',
      );
    }
    return refund;
  }

  private async complete(
    payment: Payment,
    refund: Refund,
    customerId: string,
    providerRefundRef: string | null,
    tx: DbClient,
  ) {
    const succeededAt = new Date();
    const voucherCode =
      payment.method === 'CASH'
        ? await this.catalog.issueRefundVoucher(
            refund.id,
            customerId,
            refund.amount,
            succeededAt,
            tx,
          )
        : null;
    const previous = await this.refunds.sum(
      payment.id,
      { status: 'SUCCEEDED', recoverTechnician: true },
      tx,
    );
    await this.ledger.apply(payment, refund, previous, succeededAt, tx);
    const total = await this.refunds.sum(payment.id, { status: 'SUCCEEDED' }, tx);
    const fullyRefunded = total + refund.amount === payment.amount;
    if (fullyRefunded) {
      await this.payments.update(payment.id, { status: 'REFUNDED' }, tx);
    }
    const succeeded = await this.refunds.succeed(
      refund.id,
      { succeededAt, providerRefundRef, voucherCode },
      tx,
    );
    const payload = refundSucceededSchema.parse({
      ...this.result(payment, succeeded, succeededAt),
      customerId,
      disputeId: succeeded.disputeId,
      // Mục đồ cũ dùng để vô hiệu phiếu kiểm định khi phí đã hoàn hết (docs/specs/resale.md mục 6.1).
      fullyRefunded,
    });
    await this.audit.record(
      {
        action: REFUND_SUCCEEDED,
        entityType: 'refund',
        entityId: succeeded.id,
        actorId: succeeded.actorId,
        actorRole: 'ADMIN',
        metadata: {
          ...payload,
          reason: succeeded.reason,
          recoverTechnician: succeeded.recoverTechnician,
          providerRefundRef,
        },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: REFUND_SUCCEEDED,
      aggregateType: 'refund',
      aggregateId: succeeded.id,
      payload,
    });
    return succeeded;
  }

  private result(payment: Payment, refund: Refund, succeededAt: Date): RefundResult {
    return {
      refundId: refund.id,
      paymentId: payment.id,
      bookingId: payment.bookingId,
      destination:
        payment.method === 'CASH'
          ? 'VOUCHER'
          : refund.providerRefundRef?.startsWith(MANUAL_PREFIX)
            ? 'BANK_TRANSFER'
            : 'GATEWAY',
      amount: refund.amount,
      voucherCode: refund.voucherCode,
      succeededAt: succeededAt.toISOString(),
    };
  }
}
