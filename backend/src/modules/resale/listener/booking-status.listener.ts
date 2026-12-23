/**
 * Layer listener: nhận trạng thái booking đã commit (spec §5, §9).
 * Worker nạp listener để phát hành phiếu hoặc trả tin về nháp; lỗi được relay giao lại.
 * Spring: gần với @TransactionalEventListener(AFTER_COMMIT). Đường đi: outbox → đây → ResaleInspectionService.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { bookingStatusChangedSchema } from '@homecare/shared';
import { ResaleInspectionService } from '../service/resale-inspection.service';

@Injectable()
export class BookingStatusListener {
  constructor(private readonly inspections: ResaleInspectionService) {}

  @OnEvent('booking.status_changed', { suppressErrors: false })
  async onBookingStatus(payload: unknown): Promise<void> {
    const { bookingId, to } = bookingStatusChangedSchema.parse(payload);
    if (to === 'COMPLETED' || to === 'CANCELLED') {
      await this.inspections.handleBookingStatus(bookingId, to);
    }
  }
}
