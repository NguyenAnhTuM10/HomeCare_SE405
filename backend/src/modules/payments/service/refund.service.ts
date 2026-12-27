import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { refundDecisionSchema, type RefundResult, type UserRole } from '@homecare/shared';
import type { z } from 'zod';
import { AppConfig } from '../../../common/config/app-config';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { IDEMPOTENCY_KEY_REGEX } from '../../../common/http/idempotency/idempotency.interceptor';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Payment, Refund } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import {
  canSendGatewayRequest,
  fitsRefundLimit,
  walletRefundReference,
} from '../domain/refund.policy';
import {
  GatewayRefundRejectedError,
  PAYMENT_PROVIDER,
  type PaymentProvider,
} from '../provider/payment-provider';
import { PaymentRepository } from '../repository/payment.repository';
import { RefundRepository } from '../repository/refund.repository';
import { toRefundResult } from '../mapper/refund.mapper';
import { RefundCompletionService } from './refund-completion.service';

export type RefundInput = z.input<typeof refundDecisionSchema> & {
  actor: { id: string; role: UserRole };
  idempotencyKey: string;
};

type RefundDecision = z.output<typeof refundDecisionSchema> & { recoverTechnician: boolean };

// Phải khớp cả quyết định ban đầu để một khóa hoặc khiếu nại không ghi đè khoản đã giữ.
function isSameDecision(
  refund: Refund | null | undefined,
  paymentId: string,
  decision: RefundDecision,
): refund is Refund {
  return (
    !!refund &&
    refund.paymentId === paymentId &&
    refund.amount === decision.amount &&
    refund.reason === decision.reason &&
    refund.recoverTechnician === decision.recoverTechnician &&
    refund.disputeId === (decision.disputeId ?? null)
  );
}

// 503 vì khoản hoàn chưa chốt: mã 4xx làm module khiếu nại hiểu là hoàn thất bại và gỡ quyết định (R1).
const unresolved = (message: string) =>
  new AppException('DEPENDENCY_UNAVAILABLE', message, HttpStatus.SERVICE_UNAVAILABLE);
const claimedManually = () => unresolved('Khoản hoàn đang được xử lý thủ công');

const rejectedByGateway = () =>
  AppException.conflict('REFUND_NOT_ALLOWED', 'Cổng thanh toán từ chối khoản hoàn này');

@Injectable()
export class RefundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingQueryService,
    private readonly payments: PaymentRepository,
    private readonly refunds: RefundRepository,
    private readonly completion: RefundCompletionService,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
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

    const { payment, refund, requestedAt } = await this.prisma.$transaction(async (tx) => {
      // Khóa booking trước payment như IPN/tiền mặt. Khoản PENDING vẫn chiếm hạn mức qua các replica.
      const booking = await this.bookings.getWorkflowContext(decision.bookingId, tx);
      // Lịch đã trả trước mà chưa xong: hoàn tay ở đây thì thợ vẫn tới làm mà không ai trả tiền. Hủy lịch là tiền tự về.
      if (!['WORK_DONE', 'COMPLETED', 'CANCELLED'].includes(booking.status))
        throw AppException.conflict(
          'REFUND_NOT_ALLOWED',
          'Lịch chưa xong. Hãy hủy lịch, tiền sẽ tự về Ví của khách',
        );
      const candidate = await this.payments.findSettledByBooking(booking.bookingId, tx);
      const payment = candidate && (await this.payments.lockById(candidate.id, tx));
      if (!payment)
        throw AppException.conflict(
          'REFUND_NOT_ALLOWED',
          'Lịch đặt chưa có khoản thanh toán đã thu',
        );

      let refund = await this.reserveDecision(payment, decision, actor.id, idempotencyKey, tx);
      let requestedAt: Date | null = null;
      // Khoản đã chốt được phát lại. Khoản đang chờ phải quyết định đường hoàn dưới khóa.
      if (refund.status === 'PENDING') {
        const locked = {
          payment,
          refund,
          customerId: booking.customerId,
          bookingCode: booking.code,
        };
        if (payment.method === 'CASH') {
          refund = await this.completion.complete(locked, null, tx);
        } else if (refund.toWallet) {
          // Luật ví: tiền vẫn ở HomeCare nên không gọi cổng, xong ngay trong giao dịch này. Đường trả đã chốt khi
          // lập khoản hoàn, nên đổi cấu hình không làm khoản có thể đã gửi sang cổng được trả thêm vào ví (R1).
          refund = await this.completion.complete(locked, walletRefundReference(refund.id), tx);
        } else {
          requestedAt = await this.prepareGatewayRequest(payment, refund, tx);
        }
      }
      return { payment, refund, requestedAt };
    });

    if (requestedAt) return this.sendToGateway(payment, refund, requestedAt, actor.id);
    return toRefundResult(payment, refund, refund.succeededAt!);
  }

  // Gọi cổng NGOÀI transaction. Mã hoàn đã commit cho phép thử lại sau timeout hoặc rollback.
  private async sendToGateway(
    payment: Payment,
    refund: Refund,
    requestedAt: Date,
    adminId: string,
  ): Promise<RefundResult> {
    if (!canSendGatewayRequest(requestedAt, Date.now())) {
      throw unresolved('Lệnh hoàn chờ quá lâu nên chưa được gửi, vui lòng thử lại');
    }
    let providerRefundRef: string;
    try {
      providerRefundRef = await this.provider.refund({
        refundId: refund.id,
        txnRef: payment.txnRef,
        providerTxnNo: payment.providerTxnNo!,
        amount: refund.amount,
        paidAmount: payment.amount,
        transactionDate: payment.createdAt,
        createBy: adminId,
      });
    } catch (error) {
      // Lỗi khác (timeout, mất mạng) chưa biết cổng đã hoàn hay chưa: ném tiếp, khoản giữ PENDING.
      if (!(error instanceof GatewayRefundRejectedError)) throw error;
      await this.closeRefused(refund.id, requestedAt);
      throw rejectedByGateway();
    }
    return this.closeAccepted(refund.id, providerRefundRef, adminId);
  }

  private closeRefused(refundId: string, requestedAt: Date): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await this.completion.lock(refundId, tx);
      // Lời từ chối đến muộn, sau khi admin đã nhận xử lý và có thể đã chuyển khoản: đóng FAILED lúc này sẽ
      // mất chỗ ghi mã chuyển khoản và nhả hạn mức cho một lần hoàn nữa. Để người đang nhận quyết định.
      if (locked.refund.manualClaimedBy) throw claimedManually();
      // Đã có lượt gửi mới hơn thì chỉ câu trả lời của lượt đó được đóng khoản.
      if (locked.refund.gatewayRequestedAt?.getTime() !== requestedAt.getTime()) {
        throw unresolved('Khoản hoàn đã được gửi lại, đang chờ kết quả mới');
      }
      await this.completion.fail(locked, tx);
    });
  }

  private async closeAccepted(
    refundId: string,
    providerRefundRef: string,
    adminId: string,
  ): Promise<RefundResult> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await this.completion.lock(refundId, tx);
      // Kết quả cổng có thể đến sau khi admin nhận. Vẫn ghi thành công nếu khoản còn PENDING.
      const refund =
        locked.refund.status === 'PENDING'
          ? await this.completion.complete(locked, providerRefundRef, tx)
          : locked.refund;
      // Khoản đã đóng bằng kết quả khác mà cổng vẫn báo đã hoàn: tiền có thể đã ra hai lần. Không sửa được ở
      // đây nên để lại dấu vết cho admin đòi lại.
      if (refund.providerRefundRef !== providerRefundRef) {
        await this.audit.record(
          {
            action: 'refund.gateway_conflict',
            entityType: 'refund',
            entityId: refund.id,
            actorId: adminId,
            actorRole: 'ADMIN',
            metadata: {
              paymentId: refund.paymentId,
              amount: refund.amount,
              status: refund.status,
              recordedRef: refund.providerRefundRef,
              providerRefundRef,
            },
          },
          tx,
        );
      }
      return refund.succeededAt && toRefundResult(locked.payment, refund, refund.succeededAt);
    });
    if (!result) throw unresolved('Kết quả hoàn tiền của cổng mâu thuẫn, cần đối soát');
    return result;
  }

  private async prepareGatewayRequest(
    payment: Payment,
    refund: Refund,
    tx: DbClient,
  ): Promise<Date> {
    if (refund.manualClaimedBy) throw claimedManually();
    // Khoản có thể đã gửi sang cổng cũ trước khi đổi VNPAY_PROVIDER. Hỏi nhầm cổng sẽ nhận "không có giao dịch"
    // rồi đóng khoản và nhả hạn mức, nên giữ PENDING đến khi đúng cổng chạy lại.
    if (payment.provider !== this.provider.name) {
      throw unresolved('Khoản hoàn thuộc cổng thanh toán khác, chưa thể xác nhận kết quả');
    }
    // Ghi mốc ngay trước khi nhả khóa để admin không nhận trong lúc cổng có thể còn xử lý.
    const requestedAt = new Date();
    await this.refunds.markGatewayRequested(refund.id, requestedAt, tx);
    return requestedAt;
  }

  private async reserveDecision(
    payment: Payment,
    decision: RefundDecision,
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
        !this.config.get('REFUND_TO_WALLET') &&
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
            toWallet: payment.method === 'GATEWAY' && this.config.get('REFUND_TO_WALLET'),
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
    if (!isSameDecision(refund, payment.id, decision)) {
      throw AppException.conflict(
        'IDEMPOTENCY_KEY_REUSED',
        'Khóa hoặc quyết định khiếu nại đã được dùng cho khoản hoàn khác',
      );
    }
    return refund;
  }
}
