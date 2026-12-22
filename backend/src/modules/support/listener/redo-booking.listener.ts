/**
 * Layer listener (HC-119): nhận `dispute.resolved` đã commit từ OutboxRelay, chỉ chạy ở role `worker`.
 * Khiếu nại chốt REDO thì gọi BookingWarrantyService (HC-118) tạo ca làm lại; ca đó phát `booking.created`
 * kèm thợ cũ nên dispatch tự điều phối như mọi ca mới. Luật: docs/specs/luong-nghiep-vu.md mục 5.8.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { disputeResolvedSchema, type DisputeOutcome } from '@homecare/shared';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { BookingWarrantyService } from '../../booking';

const REDO: DisputeOutcome = 'REDO';

@Injectable()
export class RedoBookingListener {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warranty: BookingWarrantyService,
  ) {}

  // [GoF: Observer] Admin chốt khiếu nại không phải chờ booking; lỗi thì relay giao lại sự kiện.
  // Sự kiện phát cùng transaction với trạng thái cuối RESOLVED nên bookingId và outcome đã được xác minh.
  // Giao trùng vẫn an toàn: createRedo trả lại ca đã tạo cho cùng disputeId (quy tắc 5).
  @OnEvent('dispute.resolved', { suppressErrors: false })
  async onDisputeResolved(payload: unknown): Promise<void> {
    const { bookingId, disputeId, outcome } = disputeResolvedSchema.parse(payload);
    if (outcome !== REDO) return;

    await this.prisma.$transaction((tx) =>
      this.warranty.createRedo({ disputeId, parentBookingId: bookingId }, tx),
    );
  }
}
