/**
 * Layer service (HC-118): tạo ca làm lại miễn phí từ ca gốc đã hoàn tất.
 * Support gọi qua BookingModule trong transaction của caller, dùng chung outbox điều phối.
 */
import { Injectable } from '@nestjs/common';
import { bookingCreatedSchema } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { Prisma } from '../../../generated/prisma/client';
import { generateBookingCode } from '../domain/booking-code';
import { getRedoBookingSchedule } from '../domain/booking-schedule.policy';
import { BookingRepository } from '../repository/booking.repository';

/** Spring: @Service. Đường đi: RedoBookingListener → đây → BookingRepository để tạo ca làm lại. */
@Injectable()
export class BookingWarrantyService {
  constructor(
    private readonly bookings: BookingRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /**
   * Support (HC-119) phải xác minh khiếu nại thuộc parentBookingId và đã được giải quyết bằng REDO trước khi gọi.
   * Gọi lại cùng disputeId trả về ca đã tạo.
   */
  async createRedo(
    { disputeId, parentBookingId }: { disputeId: string; parentBookingId: string },
    tx: DbClient,
  ) {
    // Mục 5.8: phát lại cùng quyết định chỉ trả ca cũ, kể cả khi ca làm lại đã đổi trạng thái.
    const existing = await this.bookings.findRedoByDispute(disputeId, tx);
    if (existing) return existing;

    const parent = await this.bookings.findById(parentBookingId, tx);
    if (parent?.status !== 'COMPLETED') {
      throw AppException.conflict(
        'BOOKING_REDO_PARENT_INVALID',
        'Ca gốc phải tồn tại và đã hoàn tất',
      );
    }

    // Mục 5.1: dùng thời lượng đã chốt của ca gốc để giữ khung giờ điều phối khi catalog thay đổi.
    const now = new Date();
    const durationMin = (parent.scheduledEnd.getTime() - parent.scheduledStart.getTime()) / 60_000;
    const schedule = getRedoBookingSchedule(now, durationMin);
    if (!schedule) {
      throw AppException.conflict('BOOKING_TIME_INVALID', 'Không thể xếp giờ cho ca làm lại');
    }

    // Mục 5.8: sao chép thông tin phục vụ ca gốc, ưu tiên KTV cũ và miễn toàn bộ chi phí.
    const booking = await this.bookings.insertRedo(
      {
        code: generateBookingCode(now),
        parentBookingId,
        sourceDisputeId: disputeId,
        serviceId: parent.serviceId,
        customerId: parent.customerId,
        deviceId: parent.deviceId,
        addressSnapshot: parent.addressSnapshot ?? Prisma.JsonNull,
        lat: parent.lat,
        lng: parent.lng,
        ...schedule,
        preferredTechnicianId: parent.technicianId,
        // HC-121: ca làm lại kiểm tra theo đúng phiên bản checklist của ca gốc, không lấy mẫu mới hơn.
        checklistTemplateId: parent.checklistTemplateId,
        status: 'PENDING_DISPATCH',
        paymentStatus: 'UNPAID',
        subtotal: 0,
        addOnTotal: 0,
        discount: 0,
        platformFee: 0,
        total: 0,
        voucherCode: null,
      },
      tx,
    );
    if (!booking) {
      // Sau xung đột UNIQUE, đọc lại ca đã commit. Nếu chỉ trùng mã lịch, caller có thể thử lại.
      const winner = await this.bookings.findRedoByDispute(disputeId, tx);
      if (winner) return winner;
      throw AppException.conflict('CONFLICT', 'Mã ca làm lại bị trùng, vui lòng thử lại');
    }

    // Mục 4: lưu bước đầu của timeline với lý do bảo hành và định danh ca gốc.
    const metadata = { disputeId, parentBookingId };
    await this.bookings.addStatusHistory(
      {
        bookingId: booking.id,
        from: null,
        to: booking.status,
        actorId: null,
        actorRole: 'SYSTEM',
        metadata,
      },
      tx,
    );
    // Ghi audit trong cùng giao dịch để quyết định bảo hành luôn truy vết được.
    await this.audit.record(
      { action: 'booking.created', entityType: 'booking', entityId: booking.id, metadata },
      tx,
    );
    // Dùng hợp đồng ca thường, điều phối chỉ nhận sự kiện sau khi giao dịch commit.
    await this.outbox.enqueue(tx, {
      type: 'booking.created',
      aggregateType: 'booking',
      aggregateId: booking.id,
      payload: bookingCreatedSchema.parse({
        bookingId: booking.id,
        customerId: booking.customerId,
        serviceId: booking.serviceId,
        preferredTechnicianId: booking.preferredTechnicianId,
        scheduledStart: booking.scheduledStart.toISOString(),
        scheduledEnd: booking.scheduledEnd.toISOString(),
      }),
    });
    return booking;
  }
}
