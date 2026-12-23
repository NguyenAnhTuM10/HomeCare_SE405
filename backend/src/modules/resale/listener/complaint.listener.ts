/**
 * Layer listener: nhận khiếu nại và hoàn tiền đã commit (spec §6.1), chỉ chạy ở worker.
 * Treo tin khi khách khiếu nại lịch kiểm định, gỡ treo khi xử lý xong, vô hiệu phiếu khi phí đã hoàn hết.
 * Booking không phải kiểm định được service bỏ qua.
 * Spring: gần với @TransactionalEventListener(AFTER_COMMIT). Đường đi: outbox → đây → ResaleInspectionService.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  disputeOpenedSchema,
  disputeResolvedSchema,
  refundSucceededSchema,
} from '@homecare/shared';
import { ResaleInspectionService } from '../service/resale-inspection.service';

@Injectable()
export class ComplaintListener {
  constructor(private readonly inspections: ResaleInspectionService) {}

  @OnEvent('dispute.opened', { suppressErrors: false })
  async onOpened(payload: unknown): Promise<void> {
    const { bookingId, disputeId } = disputeOpenedSchema.parse(payload);
    await this.inspections.handleDisputeOpened(bookingId, disputeId);
  }

  @OnEvent('dispute.resolved', { suppressErrors: false })
  async onResolved(payload: unknown): Promise<void> {
    const { bookingId, disputeId } = disputeResolvedSchema.parse(payload);
    await this.inspections.handleDisputeResolved(bookingId, disputeId);
  }

  @OnEvent('refund.succeeded', { suppressErrors: false })
  async onRefunded(payload: unknown): Promise<void> {
    const { bookingId, fullyRefunded } = refundSucceededSchema.parse(payload);
    if (fullyRefunded) await this.inspections.handleFullRefund(bookingId);
  }
}
