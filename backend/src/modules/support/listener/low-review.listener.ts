/**
 * Layer listener (HC-124): nhận `booking.review_submitted` đã commit từ OutboxRelay, chỉ chạy ở role `worker`.
 * Đánh giá thấp hoặc có mục nghiệm thu không đạt thì mở ticket hỗ trợ. Luật: docs/specs/support.md mục 3.1.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { z } from 'zod';
import { BookingQueryService } from '../../booking';
import { reviewTicketMessage } from '../domain/review-ticket.policy';
import { SupportTicketService } from '../service/support-ticket.service';

// Payload còn technicianId, stars, rating nên không `.strict()`: nội dung đánh giá đọc lại từ booking.
const reviewSubmittedSchema = z.object({ bookingId: z.uuid() });

@Injectable()
export class LowReviewListener {
  constructor(
    private readonly bookings: BookingQueryService,
    private readonly tickets: SupportTicketService,
  ) {}

  // [GoF: Observer] Khách gửi đánh giá không phải chờ support; lỗi thì relay giao lại sự kiện.
  // Giao trùng vẫn an toàn: openFromReview mở nhiều nhất một ticket cho mỗi lịch (quy tắc 5).
  @OnEvent('booking.review_submitted', { suppressErrors: false })
  async onReviewSubmitted(payload: unknown): Promise<void> {
    const { bookingId } = reviewSubmittedSchema.parse(payload);
    const { customerId } = await this.bookings.getDisputeContext(bookingId);
    const { code, review } = await this.bookings.getOwnedDetail(bookingId, customerId);
    const message = review && reviewTicketMessage(code, review);
    if (message) await this.tickets.openFromReview({ customerId, bookingId, message });
  }
}
