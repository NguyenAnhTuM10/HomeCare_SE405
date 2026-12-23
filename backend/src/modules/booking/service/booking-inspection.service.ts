/**
 * Lớp service booking cho luồng đồ cũ (spec resale §6.1, §6.4, §9).
 * Module resale gọi để tạo lịch kiểm định hoặc cộng phí đăng tin trong giao dịch của caller.
 * Spec resale §6.2: đọc báo giá đã duyệt và bỏ tiền sửa nếu kết quả kiểm lại không đạt.
 */
import { Injectable } from '@nestjs/common';
import type { BookingDetail, RepairEstimate } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { CatalogService } from '../../catalog';
import { BookingRepository } from '../repository/booking.repository';
import { BookingCommandService } from './booking-command.service';

/** Spring: @Service. Đường đi: các service của `resale` → đây → BookingCommandService (tạo lịch) và BookingRepository (cộng, trừ tiền). */
@Injectable()
export class BookingInspectionService {
  constructor(
    private readonly command: BookingCommandService,
    private readonly bookings: BookingRepository,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
  ) {}

  // Spec resale §6.1, §9: tái dùng lệnh đặt lịch, chỉ chuyển tiếp các trường cho phép của luồng đồ cũ.
  async create(
    customerId: string,
    input: { serviceId: string; addressId: string; scheduledStart: string; voucherCode?: string },
    tx: DbClient,
  ): Promise<BookingDetail> {
    const { serviceId, addressId, scheduledStart, voucherCode } = input;
    const service = await this.catalog.getServiceSummary(serviceId, tx);
    if (service.domain !== 'INSPECTION') {
      throw AppException.conflict('BOOKING_GUARD_FAILED', 'Dịch vụ không thuộc nhóm kiểm định');
    }
    return this.command.createInTx(
      customerId,
      {
        serviceId,
        addressId,
        scheduledStart,
        addOnIds: [],
        ...(voucherCode === undefined ? {} : { voucherCode }),
      },
      tx,
      { allowInspection: true },
    );
  }

  async addListingFee(bookingId: string, tx: DbClient): Promise<number> {
    // Spec resale §6.4: khóa booking trước khi đọc để tiền và trạng thái dùng cùng một phiên bản.
    await this.bookings.lockById(bookingId, tx);
    const booking = await this.bookings.findById(bookingId, tx);
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    const service = await this.catalog.getServiceSummary(booking.serviceId, tx);
    if (service.domain !== 'INSPECTION' || booking.status !== 'IN_PROGRESS') {
      throw AppException.conflict(
        'BOOKING_GUARD_FAILED',
        'Chỉ cộng phí đăng tin cho lịch kiểm định đang thực hiện',
      );
    }

    // Spec resale §6.4: phí thuộc sàn, giữ nguyên tiền dịch vụ và số tiền voucher đã chốt.
    const amount = await this.catalog.getResaleListingFee(tx);
    const updated = await this.bookings.updateStatusIfVersion(
      bookingId,
      booking.version,
      { platformFee: booking.platformFee + amount, total: booking.total + amount },
      tx,
    );
    if (updated !== 1) {
      throw AppException.conflict(
        'BOOKING_VERSION_CONFLICT',
        'Lịch đặt đã thay đổi, vui lòng tải lại',
      );
    }

    // Spec resale §6.4: giữ trạng thái làm việc, lưu vết số tiền cùng giao dịch nộp phiếu.
    const metadata = { amount };
    await this.bookings.addStatusHistory(
      {
        bookingId,
        from: 'IN_PROGRESS',
        to: 'IN_PROGRESS',
        actorId: null,
        actorRole: 'SYSTEM',
        metadata,
      },
      tx,
    );
    await this.audit.record(
      { action: 'booking.listing_fee_added', entityType: 'booking', entityId: bookingId, metadata },
      tx,
    );
    return amount;
  }

  async getApprovedQuote(bookingId: string, tx: DbClient) {
    const quote = await this.bookings.findApprovedQuote(bookingId, tx);
    // Các dòng đã được định giá và chốt khi RepairQuoteService ghi báo giá.
    return quote ? { ...quote, lines: quote.lines as RepairEstimate['lines'] } : null;
  }

  async removeRepairAmount(bookingId: string, quoteId: string, tx: DbClient): Promise<number> {
    // Spec resale §6.2: khóa booking trước khi đọc giá và dấu đã bỏ tiền sửa.
    await this.bookings.lockById(bookingId, tx);
    const booking = await this.bookings.findById(bookingId, tx);
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    const quote = await this.getApprovedQuote(bookingId, tx);
    if (!quote || quote.id !== quoteId) {
      throw AppException.conflict(
        'BOOKING_GUARD_FAILED',
        'Báo giá chưa được duyệt hoặc không hợp lệ',
      );
    }
    const service = await this.catalog.getServiceSummary(booking.serviceId, tx);
    if (service.domain !== 'INSPECTION' || booking.status !== 'IN_PROGRESS') {
      throw AppException.conflict(
        'BOOKING_GUARD_FAILED',
        'Chỉ bỏ tiền sửa cho lịch kiểm định đang thực hiện',
      );
    }
    if (quote.voidedAt) return 0;

    // Spec resale §6.4: chỉ trừ tiền sửa khỏi G và T; ghi dấu cùng giao dịch kiểm lại.
    const { amount } = quote;
    const updated = await this.bookings.updateStatusIfVersion(
      bookingId,
      booking.version,
      { subtotal: booking.subtotal - amount, total: booking.total - amount },
      tx,
    );
    if (updated !== 1) {
      throw AppException.conflict(
        'BOOKING_VERSION_CONFLICT',
        'Lịch đặt đã thay đổi, vui lòng tải lại',
      );
    }
    await this.bookings.voidQuote(quoteId, new Date(), tx);

    const metadata = { quoteId, amount };
    await this.bookings.addStatusHistory(
      {
        bookingId,
        from: 'IN_PROGRESS',
        to: 'IN_PROGRESS',
        actorId: null,
        actorRole: 'SYSTEM',
        metadata,
      },
      tx,
    );
    await this.audit.record(
      {
        action: 'booking.repair_amount_removed',
        entityType: 'booking',
        entityId: bookingId,
        metadata,
      },
      tx,
    );
    return amount;
  }
}
