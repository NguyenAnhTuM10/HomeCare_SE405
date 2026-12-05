/**
 * Module wiring (HC-18, PR #36): khai báo provider của booking. Chỉ export BookingTransitionService;
 * BookingRepository giữ nội bộ để module khác không tự truy vấn bảng booking (ranh giới module, CLAUDE.md quy tắc 1).
 * AuditService/OutboxService/PrismaService đến từ module dùng chung (common) nên không khai báo lại ở đây.
 */
import { Module } from '@nestjs/common';
import { BookingQueryService } from './service/booking-query.service';
import { BookingTransitionService } from './service/booking-transition.service';
import { BookingRepository } from './repository/booking.repository';
@Module({
  providers: [BookingRepository, BookingTransitionService, BookingQueryService],
  // BookingQueryService: hàm đọc cho module khác (HC-35); BookingTransitionService: đổi trạng thái.
  exports: [BookingTransitionService, BookingQueryService],
})
export class BookingModule {}
