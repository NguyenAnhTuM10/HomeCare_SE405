/**
 * Layer service (HC-63): admin xử lý khiếu nại, đi theo bảng trạng thái OPEN -> REVIEWING -> RESOLVED | REJECTED.
 * Luật: docs/specs/luong-nghiep-vu.md mục 5.8 (hoàn tiền ≤ số đã trả, ACC-2/ACC-3, thu hồi qua sổ cái PAY-5).
 * Gọi RefundService của payments qua index.ts (quy tắc 1) để hoàn tiền; kết thúc phát `dispute.resolved` cho payments mở khóa thu nhập.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  disputeResolvedSchema,
  ErrorCode,
  type DecideCashInput,
  type Dispute,
  type DisputeDetail,
  type DisputeList,
  type DisputeListQuery,
  type DisputeOutcome,
  type RejectDisputeInput,
  type ResolveDisputeInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Dispute as DisputeRow } from '../../../generated/prisma/client';
import { StorageService } from '../../../infra/storage';
import { CashPaymentService, RefundService } from '../../payments';
import { assertDisputeTransition } from '../domain/dispute.state';
import { toDispute, toDisputeDetail } from '../mapper/dispute.mapper';
import { DisputeRepository, type DisputeTransitionData } from '../repository/dispute.repository';

export const DISPUTE_RESOLVED = 'dispute.resolved';

export interface AdminActor {
  id: string;
}

@Injectable()
export class DisputeAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly disputes: DisputeRepository,
    private readonly refunds: RefundService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly storage: StorageService,
    private readonly cash: CashPaymentService,
  ) {}

  async list(query: DisputeListQuery): Promise<DisputeList> {
    const rows = await this.disputes.listPage(query);
    if (!rows) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        'Vị trí phân trang không hợp lệ',
        HttpStatus.BAD_REQUEST,
      );
    }
    const items = rows.slice(0, query.limit).map(toDispute);
    return {
      items,
      nextCursor: rows.length > query.limit ? items[items.length - 1].id : null,
    };
  }

  async get(id: string): Promise<DisputeDetail> {
    const dispute = await this.find(id);
    return toDisputeDetail(dispute, this.storage, await this.cash.getMismatch(dispute.bookingId));
  }

  async decideCash(admin: AdminActor, id: string, input: DecideCashInput): Promise<Dispute> {
    return this.prisma.$transaction(async (tx) => {
      const candidate = await this.find(id, tx);
      // Đọc lại dưới khóa booking để quyết định đối nghịch thấy kết quả đã commit.
      await this.cash.lockBooking(candidate.bookingId, tx);
      const dispute = await this.find(id, tx);
      const cash = await this.cash.getMismatch(dispute.bookingId, tx);
      if (cash?.decision === input.decision && dispute.paymentId === cash.paymentId) {
        return toDispute(dispute);
      }
      if (!cash || cash.decision !== null || dispute.status !== 'REVIEWING') {
        throw AppException.conflict(
          ErrorCode.DISPUTE_INVALID_TRANSITION,
          'Chỉ kết luận khoản tiền mặt đang được xem xét và chưa có kết quả',
        );
      }
      await this.cash.decide(dispute.bookingId, cash.paymentId, input, admin.id, tx);
      // Gắn mã giao dịch cả khi gộp để worker phát lại không tạo thêm khiếu nại.
      const data: DisputeTransitionData =
        dispute.kind === 'CASH_MISMATCH'
          ? {
              status: 'RESOLVED',
              outcome: input.decision === 'PAID' ? 'CASH_PAID' : 'CASH_UNPAID',
              resolutionNote: input.note,
              resolvedAt: new Date(),
              paymentId: cash.paymentId,
            }
          : { status: 'REVIEWING', paymentId: cash.paymentId };
      return this.applyTransition(
        admin,
        dispute,
        data,
        { action: 'dispute.cash_decided', note: input.note },
        tx,
      );
    });
  }

  // OPEN -> REVIEWING: admin nhận xử lý. Chưa có sự kiện cho payments (thu nhập đã HELD từ lúc mở).
  async review(admin: AdminActor, id: string): Promise<Dispute> {
    const dispute = await this.find(id);
    assertDisputeTransition(dispute.status, 'REVIEWING');
    return this.transition(admin, dispute, { status: 'REVIEWING', assigneeId: admin.id });
  }

  async resolve(
    admin: AdminActor,
    id: string,
    input: ResolveDisputeInput,
    idempotencyKey: string,
  ): Promise<Dispute> {
    let dispute = await this.find(id);
    await this.requireCashDecision(dispute.bookingId);
    // Gửi lại sau khi đã xong (ví dụ mất phản hồi): cùng quyết định thì trả kết quả cũ, không làm lại.
    if (
      dispute.status === 'RESOLVED' &&
      dispute.outcome === input.outcome &&
      dispute.refundAmount === (input.refundAmount ?? null)
    ) {
      return toDispute(dispute);
    }

    if (dispute.status === 'REVIEWING' && dispute.outcome === 'REFUND') {
      // Khoản hoàn đã được giữ chỗ ở lần gọi trước (có thể đã hoàn xong mà chưa kịp RESOLVED): chỉ cho phép
      // làm tiếp đúng quyết định đó, đổi sang outcome hoặc số tiền khác là 409. Bỏ qua bước giữ chỗ.
      if (input.outcome !== 'REFUND' || input.refundAmount !== dispute.refundAmount) {
        throw this.refundInProgress();
      }
    } else {
      assertDisputeTransition(dispute.status, 'RESOLVED');
      // [QUAN TRỌNG] Giữ chỗ (claim) TRƯỚC khi chạm tiền: ghi outcome=REFUND + số tiền, tăng version.
      // Nhờ khóa lạc quan, `reject` chạy đồng thời thấy version đã đổi và thua, nên không bao giờ có cảnh
      // tiền đã hoàn mà khiếu nại bị REJECTED. Claim là transaction ngắn, tách khỏi lời gọi cổng thanh toán.
      if (input.outcome === 'REFUND') dispute = await this.claimRefund(admin, dispute, input);
    }

    // Hoàn tiền chạy NGOÀI mọi transaction của khiếu nại vì nó gọi cổng thanh toán. RefundService tự ép
    // "tổng hoàn ≤ số đã trả" (ACC-2/ACC-3) và idempotent theo disputeId, nên gọi lại luôn an toàn.
    // `reason` cố định theo id khiếu nại: ghi chú tự do của admin chỉ lưu ở resolutionNote, nên đổi ghi chú
    // khi gửi lại không làm RefundService báo "quyết định khác" (IDEMPOTENCY_KEY_REUSED).
    if (input.outcome === 'REFUND') {
      try {
        await this.refunds.refund({
          bookingId: dispute.bookingId,
          amount: input.refundAmount!,
          reason: `Hoàn tiền khiếu nại ${dispute.id}`,
          disputeId: dispute.id,
          actor: { id: admin.id, role: 'ADMIN' },
          idempotencyKey,
        });
      } catch (error) {
        // Lỗi khẳng định là thất bại (4xx: vượt hạn mức, cổng từ chối, dữ liệu sai) thì gỡ claim để admin chọn
        // cách khác. Lỗi không rõ kết quả (timeout, 5xx) có thể cổng đã hoàn: giữ claim, chỉ cho thử lại đúng số tiền.
        if (error instanceof AppException && error.getStatus() < 500) {
          await this.releaseRefund(admin, dispute.id);
        }
        throw error;
      }
    }
    return this.transition(admin, dispute, {
      status: 'RESOLVED',
      outcome: input.outcome,
      refundAmount: input.refundAmount,
      resolutionNote: input.note,
      resolvedAt: new Date(),
    });
  }

  // OPEN | REVIEWING -> REJECTED với lý do bắt buộc (schema ép ở biên API).
  async reject(admin: AdminActor, id: string, input: RejectDisputeInput): Promise<Dispute> {
    const dispute = await this.find(id);
    await this.requireCashDecision(dispute.bookingId);
    if (dispute.status === 'REJECTED' && dispute.resolutionNote === input.note) {
      return toDispute(dispute);
    }
    // Khoản hoàn đã giữ chỗ thì không được từ chối nữa: tiền có thể đã ra khỏi cổng.
    if (dispute.status === 'REVIEWING' && dispute.outcome === 'REFUND') {
      throw this.refundInProgress();
    }
    assertDisputeTransition(dispute.status, 'REJECTED');
    return this.transition(admin, dispute, {
      status: 'REJECTED',
      outcome: 'REJECTED',
      resolutionNote: input.note,
      resolvedAt: new Date(),
    });
  }

  private refundInProgress(): AppException {
    return AppException.conflict(
      ErrorCode.DISPUTE_REFUND_IN_PROGRESS,
      'Khoản hoàn tiền của khiếu nại đang được xử lý, không thể đổi quyết định',
    );
  }

  // Giữ chỗ hoàn tiền: REVIEWING -> REVIEWING kèm outcome và số tiền (khóa lạc quan theo version).
  private async claimRefund(
    admin: AdminActor,
    dispute: DisputeRow,
    input: ResolveDisputeInput,
  ): Promise<DisputeRow> {
    await this.transition(
      admin,
      dispute,
      { status: 'REVIEWING', outcome: 'REFUND', refundAmount: input.refundAmount },
      { action: 'dispute.refund_started', note: `Bắt đầu hoàn ${input.refundAmount} VND` },
    );
    return this.find(dispute.id);
  }

  // Gỡ giữ chỗ khi RefundService từ chối dứt khoát: đọc lại version mới nhất rồi xóa outcome và số tiền.
  private async releaseRefund(admin: AdminActor, id: string): Promise<void> {
    const current = await this.find(id);
    if (current.status !== 'REVIEWING' || current.outcome !== 'REFUND') return;
    await this.transition(
      admin,
      current,
      { status: 'REVIEWING', outcome: null, refundAmount: null },
      { action: 'dispute.refund_released', note: 'Hoàn tiền thất bại, gỡ giữ chỗ' },
    );
  }

  private async requireCashDecision(bookingId: string, tx?: DbClient): Promise<void> {
    if (await this.cash.hasPendingDecision(bookingId, tx)) {
      throw AppException.conflict(
        ErrorCode.DISPUTE_CASH_DECISION_REQUIRED,
        'Vui lòng kết luận khoản tiền mặt trước khi đóng khiếu nại',
      );
    }
  }

  private async find(id: string, tx?: DbClient): Promise<DisputeRow> {
    const dispute = await this.disputes.findById(id, tx);
    if (!dispute) throw AppException.notFound('Không tìm thấy khiếu nại');
    return dispute;
  }

  /**
   * Một transaction: đổi trạng thái (khóa lạc quan theo version) + history + audit, và Outbox `dispute.resolved`
   * khi chuyển sang trạng thái cuối (CLAUDE.md quy tắc 5).
   */
  private async transition(
    admin: AdminActor,
    dispute: DisputeRow,
    data: DisputeTransitionData,
    meta: { action?: string; note?: string } = {},
  ): Promise<Dispute> {
    return this.prisma.$transaction(async (tx) => {
      if (data.resolvedAt || meta.action === 'dispute.refund_started') {
        // Kiểm lại dưới khóa booking để khách không thể phủ nhận giữa lúc xét và ghi.
        await this.cash.lockBooking(dispute.bookingId, tx);
        await this.requireCashDecision(dispute.bookingId, tx);
      }
      return this.applyTransition(admin, dispute, data, meta, tx);
    });
  }

  private async applyTransition(
    admin: AdminActor,
    dispute: DisputeRow,
    data: DisputeTransitionData,
    meta: { action?: string; note?: string },
    tx: DbClient,
  ): Promise<Dispute> {
    // updateMany kèm status + version: hai admin cùng bấm thì chỉ một bên thắng, bên kia nhận 409.
    const count = await this.disputes.transitionIfVersion(
      dispute.id,
      { status: dispute.status, version: dispute.version },
      data,
      tx,
    );
    if (count === 0) {
      throw AppException.conflict(
        ErrorCode.DISPUTE_INVALID_TRANSITION,
        'Khiếu nại vừa được cập nhật, vui lòng tải lại',
      );
    }
    await this.disputes.addHistory(
      {
        disputeId: dispute.id,
        from: dispute.status,
        to: data.status,
        actorId: admin.id,
        actorRole: 'ADMIN',
        note: meta.note ?? data.resolutionNote ?? null,
      },
      tx,
    );
    await this.audit.record(
      {
        action: meta.action ?? `dispute.${data.status.toLowerCase()}`,
        entityType: 'dispute',
        entityId: dispute.id,
        actorId: admin.id,
        actorRole: 'ADMIN',
        metadata: {
          bookingId: dispute.bookingId,
          from: dispute.status,
          to: data.status,
          outcome: data.outcome ?? null,
          refundAmount: data.refundAmount ?? null,
        },
      },
      tx,
    );
    const row = await this.disputes.findById(dispute.id, tx);
    if (data.resolvedAt && data.outcome) {
      await this.outbox.enqueue(tx, {
        type: DISPUTE_RESOLVED,
        aggregateType: 'dispute',
        aggregateId: dispute.id,
        payload: disputeResolvedSchema.parse({
          bookingId: dispute.bookingId,
          disputeId: dispute.id,
          occurredAt: data.resolvedAt.toISOString(),
          outcome: data.outcome satisfies DisputeOutcome,
        }),
      });
    }
    return toDispute(row!);
  }
}
