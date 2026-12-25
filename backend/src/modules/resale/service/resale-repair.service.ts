/**
 * Layer service: sửa cho đạt chuẩn trong lượt kiểm định (spec §4.1, §6.2).
 * `booking` giữ báo giá và tiền; service này quyết định khi nào được báo giá và chấm kết quả lần hai.
 * Spring: @Service. Đường đi: ResaleInspectionController → đây → domain/recheck → `booking` (tiền) và
 * ResaleRepository (phiếu).
 */
import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { RecheckInspectionInput, SubmitInspectionReportResponse } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { BookingInspectionService, BookingQueryService, InspectionQuoteGate } from '../../booking';
import { CatalogService } from '../../catalog';
import { getAssignedInspectionBooking, missingInspection } from './inspection-access';
import { REPORT_TTL_MS, canPublish, gradeInspection } from '../domain/inspection-grade';
import { assertRecheckResults, mergeRecheck } from '../domain/recheck';
import { firstInspectionResults, readItemSnapshot } from '../mapper/resale.mapper';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleAccessService } from './resale-access.service';
import { ResaleHistoryService } from './resale-history.service';
import { ResalePhotoService, deferPhotoError } from './resale-photo.service';

@Injectable()
export class ResaleRepairService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resale: ResaleRepository,
    private readonly booking: BookingInspectionService,
    private readonly bookingQuery: BookingQueryService,
    private readonly gate: InspectionQuoteGate,
    private readonly catalog: CatalogService,
    private readonly photos: ResalePhotoService,
    private readonly history: ResaleHistoryService,
    private readonly access: ResaleAccessService,
  ) {}

  // `booking` không import `resale` nên không tự biết phiếu có đạt không; đăng ký câu trả lời lúc khởi động.
  onModuleInit(): void {
    this.gate.register((bookingId, tx) => this.quoteEligibility(bookingId, tx));
  }

  // Được báo giá khi phiếu lần một đã nộp, kết luận FAILED và chưa kiểm lại. Loại máy lấy từ bản chụp lúc đặt.
  private async quoteEligibility(bookingId: string, tx: DbClient) {
    const inspection = await this.resale.findInspection(bookingId, tx);
    if (!inspection?.submittedAt || inspection.grade !== 'FAILED' || inspection.recheckedAt)
      return null;
    const { category } = readItemSnapshot(inspection);
    return category === 'WASHER' || category === 'FRIDGE' ? { category } : null;
  }

  /**
   * Một giao dịch, khóa booking trước: đúng KTV, đang IN_PROGRESS, có báo giá đã duyệt, chưa kiểm lại → chấm lại cả
   * bảng sau khi ghép → đạt thì cộng phí đăng tin, không đạt thì `removeRepairAmount` → ghi kết quả lần hai, kết luận
   * và hạn mới. Mẫu phiếu và ảnh trong kho kiểm trước khi mở giao dịch.
   * Lỗi: không có báo giá đã duyệt BOOKING_GUARD_FAILED; đã kiểm lại RESALE_REPORT_EXISTS; người khác 404.
   */
  async recheck(
    technicianId: string,
    bookingId: string,
    input: RecheckInspectionInput,
  ): Promise<SubmitInspectionReportResponse> {
    // §6.2, §7: kiểm phân công trước khi đọc mẫu và kho ảnh; người ngoài nhận cùng lỗi 404.
    const inspection = await this.resale.findInspection(bookingId);
    if (!inspection) throw missingInspection();
    const booking = await getAssignedInspectionBooking(
      this.bookingQuery,
      bookingId,
      technicianId,
      this.prisma,
      false,
    );
    const template = await this.catalog.getChecklistTemplate(inspection.checklistTemplateId);
    assertRecheckResults(template.items, input.results);
    const checkRecheck = async (tx?: DbClient) => {
      const locked = tx
        ? await getAssignedInspectionBooking(this.bookingQuery, bookingId, technicianId, tx, true)
        : booking;
      const report = tx ? await this.resale.findInspection(bookingId, tx) : inspection;
      if (!report) throw missingInspection();
      if (report.recheckedAt)
        throw AppException.conflict('RESALE_REPORT_EXISTS', 'Kết quả kiểm lại đã được nộp');
      if (locked.status !== 'IN_PROGRESS' || !report.submittedAt || report.grade !== 'FAILED')
        throw AppException.conflict(
          'BOOKING_GUARD_FAILED',
          'Chỉ kiểm lại phiếu không đạt khi lịch kiểm định đang thực hiện',
        );
      const quote = await this.booking.getApprovedQuote(bookingId, tx ?? this.prisma);
      if (!quote || quote.voidedAt)
        throw AppException.conflict('BOOKING_GUARD_FAILED', 'Báo giá sửa chưa được duyệt');

      return { locked, report, quote };
    };

    // §6.2: chưa duyệt thì trả 409 trước cả bước kiểm thư mục ảnh.
    const prepared = await checkRecheck();
    const photoError = await this.photos
      .assertRecheckPhotosUploaded(prepared.report.bookingId, prepared.quote.id, input.photoKeys)
      .catch(deferPhotoError);

    return this.prisma.$transaction(async (tx) => {
      // §6.7: chỉ ghi tiền cho đúng báo giá đã kiểm ảnh và vẫn còn hiệu lực.
      const { locked, report, quote } = await checkRecheck(tx);
      await this.access.assertAccountActive(technicianId, tx);
      if (quote.id !== prepared.quote.id)
        throw AppException.conflict('BOOKING_GUARD_FAILED', 'Báo giá sửa đã thay đổi');
      if (photoError) throw photoError;

      const grade = gradeInspection(mergeRecheck(firstInspectionResults(report), input.results));
      const publishable = canPublish(grade);
      const recheckedAt = new Date();
      const listingFee = await this.settleRepair(bookingId, quote.id, publishable, tx);
      await this.resale.updateInspection(
        report.id,
        {
          recheckResults: input.results,
          recheckPhotoKeys: input.photoKeys,
          repairQuoteId: quote.id,
          repairedItems: quote.lines.map(({ title }) => title),
          recheckedAt,
          grade,
          expiresAt: new Date(recheckedAt.getTime() + REPORT_TTL_MS),
          listingFee,
        },
        tx,
      );
      await this.history.recordReport(
        { inspectionId: report.id, bookingId, technicianId, grade },
        tx,
      );
      const { total } = await this.bookingQuery.getPaymentContext(bookingId, locked.customerId, tx);
      return { grade, canPublish: publishable, listingFee, total };
    });
  }

  // §6.2, §6.4: giữ tiền sửa nếu máy đạt; nếu vẫn hỏng, bỏ tiền sửa trước khi khách trả.
  private async settleRepair(bookingId: string, quoteId: string, passed: boolean, tx: DbClient) {
    if (passed) return this.booking.addListingFee(bookingId, tx);
    await this.booking.removeRepairAmount(bookingId, quoteId, tx);
    return 0;
  }
}
