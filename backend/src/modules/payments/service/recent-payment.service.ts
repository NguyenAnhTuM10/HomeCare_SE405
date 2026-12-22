import { Injectable } from '@nestjs/common';
import type { CustomerRecentPaymentPage, HomeOverviewPayment } from '@homecare/shared';
import { BookingQueryService } from '../../booking';
import { CatalogService } from '../../catalog';
import { PaymentRepository } from '../repository/payment.repository';

/**
 * HC-98: cổng đọc công khai của payments cho trang chủ khách — chỉ giao dịch gần đây của các lịch
 * thuộc chính khách. Lọc chủ sở hữu qua BookingQueryService (quy tắc 1, 3).
 */
@Injectable()
export class RecentPaymentService {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly bookings: BookingQueryService,
    private readonly catalog: CatalogService,
  ) {}

  async getRecentForCustomer(customerId: string, limit = 3): Promise<CustomerRecentPaymentPage> {
    const bookingRefs = await this.bookings.getCustomerPaymentBookings(customerId);
    if (bookingRefs.length === 0) return { total: 0, items: [] };
    const bookingIds = bookingRefs.map((booking) => booking.id);
    const [total, rows] = await Promise.all([
      this.payments.countByBookingIds(bookingIds),
      this.payments.findRecentByBookingIds(bookingIds, limit),
    ]);
    const bookingById = new Map(bookingRefs.map((booking) => [booking.id, booking]));
    const serviceIds = [...new Set(bookingRefs.map((booking) => booking.serviceId))];
    const summaries = await this.catalog.getServiceSummaries(serviceIds);
    const titleByServiceId = new Map(summaries.map((summary) => [summary.id, summary.title]));

    const items: HomeOverviewPayment[] = rows.map((row) => {
      const booking = bookingById.get(row.bookingId);
      return {
        id: row.id,
        bookingId: row.bookingId,
        serviceTitle: booking
          ? (titleByServiceId.get(booking.serviceId) ?? 'Dịch vụ HomeCare')
          : 'Dịch vụ HomeCare',
        amount: row.amount,
        status: row.status,
        method: row.method,
        paidAt: row.paidAt ? row.paidAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      };
    });
    return { total, items };
  }
}
