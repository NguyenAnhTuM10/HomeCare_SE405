/**
 * Layer service (HC-63): tự mở khiếu nại khi hai bên khai lệch tiền mặt (PAY-6, sự kiện `payment.cash_disputed`).
 * Chạy ở worker, chỉ cần DB + audit + outbox nên không kéo theo booking hay kho ảnh. CashDisputeListener gọi.
 * Handler phải idempotent vì Outbox giao ít nhất một lần: `payment_id` unique trong bảng chặn bản thứ hai.
 */
import { Injectable, Logger } from '@nestjs/common';
import { paymentCashDisputedSchema } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { Prisma } from '../../../generated/prisma/client';
import { DisputeRepository } from '../repository/dispute.repository';
import { DisputeOpenerService } from './dispute-opener.service';

export const CASH_MISMATCH_MERGED = 'dispute.cash_mismatch_merged';

const CASH_MISMATCH_DESCRIPTION =
  'Hệ thống tự mở: khách và kỹ thuật viên khai lệch số tiền mặt đã thu, cần admin đối soát.';

@Injectable()
export class CashDisputeService {
  private readonly logger = new Logger(CashDisputeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly disputes: DisputeRepository,
    private readonly opener: DisputeOpenerService,
    private readonly audit: AuditService,
  ) {}

  async openForCashMismatch(payload: unknown): Promise<void> {
    const event = paymentCashDisputedSchema.parse(payload);
    // Đường nhanh cho sự kiện phát lại: đã có khiếu nại của giao dịch này thì dừng, không ghi gì.
    if (await this.disputes.findByPaymentId(event.paymentId)) return;

    try {
      await this.prisma.$transaction((tx) =>
        this.opener.open(
          {
            bookingId: event.bookingId,
            customerId: event.customerId,
            technicianId: event.technicianId,
            kind: 'CASH_MISMATCH',
            description: CASH_MISMATCH_DESCRIPTION,
            photoKeys: [],
            paymentId: event.paymentId,
          },
          { id: null, role: null },
          tx,
        ),
      );
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
        throw error;
      }
      // Hai bản phát lại chạy đồng thời: bản kia đã thắng ở unique payment_id, bỏ qua là đúng.
      // Không có khiếu nại theo payment_id nghĩa là vi phạm đến từ index "một khiếu nại mở mỗi booking":
      // khoản lệch tiền mặt bị gộp vào khiếu nại đang mở. Phải để lại dấu vết cho admin đối soát, không được nuốt im.
      if (await this.disputes.findByPaymentId(event.paymentId)) return;
      await this.recordMerged(event.bookingId, event.paymentId);
    }
  }

  private async recordMerged(bookingId: string, paymentId: string): Promise<void> {
    const active = await this.disputes.findActiveByBooking(bookingId);
    this.logger.error(
      `Booking ${bookingId} đã có khiếu nại đang mở (${active?.id ?? 'không rõ'}), khoản tiền mặt lệch ${paymentId} bị gộp, cần admin đối soát`,
    );
    if (!active) return;
    // Sự kiện phát lại cùng paymentId vẫn rơi vào nhánh này: chỉ ghi audit một lần cho mỗi paymentId.
    const done = await this.prisma.auditLog.findFirst({
      where: {
        action: CASH_MISMATCH_MERGED,
        entityId: active.id,
        metadata: { path: ['paymentId'], equals: paymentId },
      },
    });
    if (done) return;
    await this.audit.record({
      action: CASH_MISMATCH_MERGED,
      entityType: 'dispute',
      entityId: active.id,
      metadata: { paymentId, bookingId },
    });
  }
}
