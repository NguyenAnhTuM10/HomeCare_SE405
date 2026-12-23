import { Injectable } from '@nestjs/common';
import type { BookingReview } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { isFreeRedo } from '../domain/booking.state';
import { BookingRepository } from '../repository/booking.repository';

/** Spring: @Service. Đường đi: BookingController → đây → BookingRepository để tính lại điểm KTV. */
@Injectable()
export class BookingReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  submit(bookingId: string, customerId: string, { stars, comment, details }: BookingReview) {
    return this.prisma.$transaction(async (tx) => {
      await this.bookings.lockOwnedById(bookingId, customerId, tx);
      const booking = await this.bookings.findOwnedById(bookingId, customerId, tx);
      if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
      const { technicianId, status, paymentStatus } = booking;
      if (
        status !== 'COMPLETED' ||
        (paymentStatus !== 'PAID' && !isFreeRedo(booking)) ||
        !technicianId ||
        technicianId === customerId
      )
        throw AppException.conflict('BOOKING_GUARD_FAILED', 'Lịch này chưa đủ điều kiện đánh giá');
      if (await this.bookings.hasReview(bookingId, tx))
        throw AppException.conflict('BOOKING_GUARD_FAILED', 'Bạn đã đánh giá lịch này');

      // TechnicianModule imports BookingModule. Resolve its public functions after Nest bootstrap.
      const { lockTechnicianRating, setTechnicianRating } = await import('../../technician');
      await lockTechnicianRating(tx, technicianId);
      await this.bookings.createReview(
        { bookingId, technicianId, stars, details, comment: comment || null },
        tx,
      );
      const rating = (await this.bookings.averageTechnicianStars(technicianId, tx)) ?? stars;
      await setTechnicianRating(tx, technicianId, rating);
      const metadata = { bookingId, technicianId, stars, rating };
      const action = 'booking.review_submitted';
      await this.audit.record(
        {
          action,
          entityType: 'booking',
          entityId: bookingId,
          actorId: customerId,
          actorRole: 'CUSTOMER',
          metadata,
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: action,
        aggregateType: 'booking',
        aggregateId: bookingId,
        payload: metadata,
      });
      return { stars, details, comment: comment || undefined };
    });
  }
}
