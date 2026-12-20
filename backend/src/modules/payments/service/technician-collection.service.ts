/**
 * Layer service HC-105: đọc số tiền và trạng thái thu của lịch đã giao cho KTV.
 * PaymentsController gọi khi app cần cập nhật nút thu tiền.
 */
import { Injectable } from '@nestjs/common';
import type { TechnicianCollection } from '@homecare/shared';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { BookingQueryService } from '../../booking';
import { CustomerDebtService } from '../../customer-debts';
import { resolveTechnicianCollection } from '../domain/technician-collection';
import { PaymentRepository } from '../repository/payment.repository';

@Injectable()
export class TechnicianCollectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingQueryService,
    private readonly debts: CustomerDebtService,
    private readonly payments: PaymentRepository,
  ) {}

  get(bookingId: string, technicianId: string): Promise<TechnicianCollection> {
    // HC-105: giữ cùng ảnh chụp dữ liệu để lượt poll không ghép booking cũ với khoản vừa chốt.
    return this.prisma.$transaction(
      async (tx) => {
        const booking = await this.bookings.getTechnicianCollectionContext(
          bookingId,
          technicianId,
          tx,
        );
        const snapshot = { bookingId, booking };
        const now = new Date();
        if (booking.paymentStatus === 'PAID') {
          const settled = await this.payments.findSettledByBooking(bookingId, tx);
          return resolveTechnicianCollection({ ...snapshot, settled }, now);
        }
        if (booking.status !== 'WORK_DONE') return resolveTechnicianCollection(snapshot, now);

        // PAY-3/PAY-6: dùng cùng truy vấn nợ và payment với collect để READY khớp điều kiện báo thu.
        const debt = await this.debts.findUnpaidService(bookingId, tx);
        if (debt) return resolveTechnicianCollection({ ...snapshot, hasServiceDebt: true }, now);
        const cash = await this.payments.findLatestCash(bookingId, tx);
        const gateway =
          cash?.status === 'PENDING'
            ? null
            : await this.payments.findActiveGateway(bookingId, now, tx);
        return resolveTechnicianCollection({ ...snapshot, cash, gateway }, new Date());
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
