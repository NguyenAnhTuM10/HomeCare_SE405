/**
 * Layer service HC-127: hoàn thủ công hai bước khi cổng không xác nhận (payments.md mục 12, luật R1 đến R6).
 * PaymentsController gọi. Đóng khoản qua RefundCompletionService, không gọi cổng.
 */
import { Injectable } from '@nestjs/common';
import type {
  ConfirmManualRefund,
  PendingRefund,
  RefundResult,
  ReleaseManualRefund,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { Prisma, type Refund } from '../../../generated/prisma/client';
import { canClaimManualRefund, manualRefundReference } from '../domain/refund.policy';
import { toPendingRefund, toRefundResult } from '../mapper/refund.mapper';
import { RefundRepository } from '../repository/refund.repository';
import { RefundCompletionService, type LockedRefund } from './refund-completion.service';

const PENDING_LIST_LIMIT = 100;
const notPending = () =>
  AppException.conflict('REFUND_NOT_ALLOWED', 'Khoản hoàn không còn chờ xác nhận');
const notClaimed = () =>
  AppException.conflict('REFUND_NOT_ALLOWED', 'Khoản hoàn chưa có người nhận xử lý');
const claimedByAnother = () =>
  AppException.conflict('CONFLICT', 'Khoản hoàn đã có quản trị viên khác nhận xử lý');

@Injectable()
export class ManualRefundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refunds: RefundRepository,
    private readonly completion: RefundCompletionService,
    private readonly audit: AuditService,
  ) {}

  async listPending(): Promise<PendingRefund[]> {
    // Hiện người đang nhận trong danh sách để admin kiểm tra lại trước khi chuyển khoản.
    const rows = await this.refunds.listPending(PENDING_LIST_LIMIT);
    return rows.map((refund) => toPendingRefund(refund, refund.payment));
  }

  claim(refundId: string, adminId: string): Promise<PendingRefund> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await this.lockGateway(refundId, tx);
      const { refund, payment } = locked;
      if (refund.status !== 'PENDING') throw notPending();

      // R3 xét trước R2: người đang giữ khóa được đọc lại kết quả dù lần gửi gần nhất chưa qua mốc.
      if (refund.manualClaimedBy === adminId) return toPendingRefund(refund, payment);
      if (refund.manualClaimedBy) throw claimedByAnother();
      const now = new Date();
      if (!canClaimManualRefund(refund, now)) {
        throw AppException.conflict('CONFLICT', 'Cổng còn có thể trả lời, thử lại sau một phút');
      }
      const claimed = await this.refunds.setManualClaim(refund.id, { adminId, claimedAt: now }, tx);
      await this.record('refund.manual_claimed', locked, adminId, {}, tx);
      return toPendingRefund(claimed, payment);
    });
  }

  release(
    refundId: string,
    { note, claimedAt }: ReleaseManualRefund,
    adminId: string,
  ): Promise<PendingRefund> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await this.lockGateway(refundId, tx);
      const { refund, payment } = locked;
      if (refund.status !== 'PENDING') throw notPending();
      if (!refund.manualClaimedBy) throw notClaimed();
      // Lệnh bỏ nhận gửi lại muộn mang giờ của lượt nhận cũ: không được xóa lượt nhận của người đến sau.
      if (refund.manualClaimedAt?.getTime() !== Date.parse(claimedAt)) throw claimedByAnother();

      // R6 cho phép admin khác mở lại đường qua cổng, giữ người nhận cũ và lý do trong audit.
      const released = await this.refunds.setManualClaim(refund.id, null, tx);
      await this.record(
        'refund.manual_released',
        locked,
        adminId,
        { note, claimedBy: refund.manualClaimedBy },
        tx,
      );
      return toPendingRefund(released, payment);
    });
  }

  async confirm(
    refundId: string,
    { reference, note }: ConfirmManualRefund,
    adminId: string,
  ): Promise<RefundResult> {
    const manualRef = manualRefundReference(reference);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await this.lockGateway(refundId, tx);
        const { refund, payment } = locked;
        // R5 xét trước trạng thái và người nhận để mọi lần phát lại đúng mã đều trả kết quả cũ.
        if (
          refund.status === 'SUCCEEDED' &&
          refund.succeededAt &&
          refund.providerRefundRef === manualRef
        ) {
          return toRefundResult(payment, refund, refund.succeededAt);
        }
        if (refund.status !== 'PENDING') throw notPending();
        if (!refund.manualClaimedBy) throw notClaimed();
        if (refund.manualClaimedBy !== adminId) throw claimedByAnother();

        // R4: tiền lấy từ dòng đã khóa, đóng cùng đường qua cổng để sổ cái và outbox khớp nhau.
        const succeeded = await this.completion.complete(locked, manualRef, tx);
        await this.record('refund.manually_confirmed', locked, adminId, { reference, note }, tx);
        return toRefundResult(payment, succeeded, succeeded.succeededAt!);
      });
    } catch (error) {
      // R5: DB xử lý cả hai admin dùng cùng mã cho hai khoản khác nhau cùng lúc.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw AppException.conflict('CONFLICT', 'Mã chuyển khoản đã dùng cho khoản hoàn khác');
      }
      throw error;
    }
  }

  private async lockGateway(refundId: string, tx: DbClient): Promise<LockedRefund> {
    const locked = await this.completion.lock(refundId, tx);
    // Kiểm phương thức trước cả phát lại theo mục 12. Hoàn tiền mặt chỉ cấp voucher.
    if (locked.payment.method !== 'GATEWAY') {
      throw AppException.conflict(
        'REFUND_NOT_ALLOWED',
        'Chỉ xác nhận thủ công khoản hoàn qua cổng',
      );
    }
    return locked;
  }

  // Ghi riêng admin thao tác vì người nhận, bỏ nhận hoặc xác nhận có thể khác người yêu cầu hoàn.
  private record(
    action: 'refund.manual_claimed' | 'refund.manual_released' | 'refund.manually_confirmed',
    { payment, refund }: LockedRefund,
    actorId: string,
    detail: { reference?: string; note?: string; claimedBy?: Refund['manualClaimedBy'] },
    tx: DbClient,
  ) {
    return this.audit.record(
      {
        action,
        entityType: 'refund',
        entityId: refund.id,
        actorId,
        actorRole: 'ADMIN',
        metadata: { paymentId: payment.id, amount: refund.amount, ...detail },
      },
      tx,
    );
  }
}
