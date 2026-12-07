/**
 * Layer service (HC-18, PR #36): các truy vấn ĐỌC của module booking cho module khác dùng qua `index.ts`.
 * Tách khỏi BookingTransitionService (chỉ lo GHI/đổi trạng thái) để mỗi service một việc.
 * Ai gọi: technician/dispatch của gói 2 (HC-35) đọc ngữ cảnh trước khi chuyển trạng thái trong CÙNG transaction;
 * support của gói 3 (HC-45: chat khách–thợ); technician availability (HC-31) đọc lịch bận của KTV.
 * Gọi xuống: BookingRepository.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode, type BookingStatus, type ServiceDomain } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { BookingRepository } from '../repository/booking.repository';

/** What another module needs to prepare a booking transition — nothing more (no address, no prices). */
export interface BookingWorkflowContext {
  bookingId: string;
  status: BookingStatus;
  technicianId: string | null;
  customerId: string;
  version: number;
  scheduledStart: Date;
  serviceDomain: ServiceDomain;
}

/** What the booking chat (support module, HC-45) needs: who is in it and how far the booking has got. */
export interface BookingChatContext {
  customerId: string;
  /** User id of the assigned technician */
  technicianId: string | null;
  status: BookingStatus;
  /**
   * When the booking became COMPLETED or CANCELLED (booking_status_history). Null while it is still
   * running, or if an ended booking has no history row (written by hand): treat that as long ended.
   */
  endedAt: Date | null;
}

@Injectable()
export class BookingQueryService {
  constructor(private readonly bookings: BookingRepository) {}

  async findTechnicianIdsWithOverlappingBookings(
    technicianIds: string[],
    scheduledStart: Date,
    scheduledEnd: Date,
    tx?: DbClient,
  ): Promise<string[]> {
    // Khi HC-31 đã lọc hết ứng viên, trả ngay vì không có KTV nào cần kiểm lịch.
    if (technicianIds.length === 0) return [];

    // Kiểm tra khoảng giờ có độ dài dương ở service để Repository chỉ chịu trách nhiệm đọc DB.
    if (!(scheduledStart < scheduledEnd)) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        'Giờ kết thúc phải sau giờ bắt đầu',
        HttpStatus.BAD_REQUEST,
      );
    }

    // HC-31 gọi qua index.ts. BookingRepository giữ truy vấn của bảng booking trong module chủ
    // theo CLAUDE.md quy tắc 1, rồi service bảo đảm hợp đồng trả mỗi KTV bận đúng một lần.
    const overlappingTechnicianIds = await this.bookings.findTechnicianIdsWithOverlappingBookings(
      technicianIds,
      scheduledStart,
      scheduledEnd,
      tx,
    );
    return [...new Set(overlappingTechnicianIds)];
  }

  /**
   * Ngữ cảnh để module khác chuẩn bị chuyển trạng thái booking.
   * - `tx` bắt buộc: caller mở transaction, đọc ngữ cảnh, rồi gọi `transition(..., tx)` trong cùng transaction.
   * - `lock: true` (mặc định): khóa dòng booking (FOR UPDATE) tới hết transaction, để hai request song song
   *   (vd thợ bấm "Bắt đầu đi" hai lần) không cùng đọc trạng thái cũ. `transition` vẫn còn khóa lạc quan
   *   theo `version` làm lớp bảo vệ thứ hai.
   * - Không có booking -> 404. Kiểm tra quyền (đúng thợ được gán) là việc của caller + bảng luật trong domain.
   */
  async getWorkflowContext(
    bookingId: string,
    tx: DbClient,
    options: { lock?: boolean } = {},
  ): Promise<BookingWorkflowContext> {
    if (options.lock ?? true) await this.bookings.lockById(bookingId, tx);

    const row = await this.bookings.findWorkflowContext(bookingId, tx);
    if (!row) throw AppException.notFound('Không tìm thấy lịch đặt');

    // Trả object phẳng thay vì row Prisma: caller không phụ thuộc vào cấu trúc bảng của module booking.
    return {
      bookingId: row.id,
      status: row.status,
      technicianId: row.technicianId,
      customerId: row.customerId,
      version: row.version,
      scheduledStart: row.scheduledStart,
      serviceDomain: row.service.domain,
    };
  }

  /**
   * Ngữ cảnh cho chat khách–thợ (HC-45). Chỉ đọc, không khóa, không cần transaction.
   * Không có booking -> null (không ném 404): support tự trả 404 "không tìm thấy cuộc trò chuyện" cho mọi
   * trường hợp không được xem, để người ngoài không phân biệt được booking có tồn tại hay không.
   */
  async getChatContext(bookingId: string, tx?: DbClient): Promise<BookingChatContext | null> {
    const row = await this.bookings.findChatContext(bookingId, tx);
    if (!row) return null;

    return {
      customerId: row.customerId,
      technicianId: row.technicianId,
      status: row.status,
      // Như technician.service (TEC-4): thiếu dòng lịch sử thì null, phía gọi coi là đã hết hạn (an toàn theo hướng đóng).
      endedAt: row.statusHistory[0]?.createdAt ?? null,
    };
  }
}
