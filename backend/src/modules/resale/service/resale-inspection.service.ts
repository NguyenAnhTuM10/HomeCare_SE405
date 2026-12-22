/**
 * Layer service: đặt lịch theo hồ sơ và phát hành phiếu khi booking kết thúc (spec §4.1, §5, §6.2).
 * Controller gọi lúc đặt; listener worker gọi sau khi trạng thái booking đã commit.
 */
import { Injectable } from '@nestjs/common';
import {
  RESALE_CATEGORIES,
  type BookingStatus,
  type BookResaleInspectionInput,
  type BookResaleInspectionResponse,
  type ResaleCategory,
  type ResaleOption,
  type TechnicianInspection,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { BookingInspectionService, BookingQueryService } from '../../booking';
import { CatalogService } from '../../catalog';
import { canPublish } from '../domain/inspection-grade';
import { assertListingTransition } from '../domain/listing.state';
import { serialKeyOf } from '../domain/serial-key';
import {
  inspectionResults,
  itemSnapshot,
  readItemSnapshot,
  toTechnicianInspection,
} from '../mapper/resale.mapper';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleHistoryService } from './resale-history.service';

const SERVICE_CODE: Record<ResaleCategory, string> = {
  WASHER: 'inspection-washer',
  FRIDGE: 'inspection-fridge',
};

@Injectable()
export class ResaleInspectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resale: ResaleRepository,
    private readonly booking: BookingInspectionService,
    private readonly bookingQuery: BookingQueryService,
    private readonly catalog: CatalogService,
    private readonly history: ResaleHistoryService,
  ) {}

  async options(): Promise<ResaleOption[]> {
    // §6.4: hiển thị phí cấu hình trước khi đặt, booking vẫn tự tính tiền từ catalog.
    const [settings, listingFee, ...services] = await Promise.all([
      this.catalog.getPricingSettings(),
      this.catalog.getResaleListingFee(),
      ...RESALE_CATEGORIES.map((category) =>
        this.catalog.getInspectionService(SERVICE_CODE[category]),
      ),
    ]);
    return RESALE_CATEGORIES.map((category, index) => ({
      category,
      inspectionFee: services[index].basePrice,
      durationMin: services[index].durationMin,
      platformFee: settings.platformFee,
      listingFee,
    }));
  }

  async book(
    sellerId: string,
    listingId: string,
    input: BookResaleInspectionInput,
  ): Promise<BookResaleInspectionResponse> {
    return this.prisma.$transaction(async (tx) => {
      // §6.7: khóa tin trước khi tạo lịch; yêu cầu khác key phải đọc lại trạng thái sau khóa.
      const missing = () => AppException.notFound('Không tìm thấy tin đăng');
      if (!(await this.resale.lockListing(listingId, sellerId, tx))) throw missing();
      const listing = await this.resale.findOwnedById(listingId, sellerId, tx);
      if (!listing) throw missing();
      assertListingTransition(listing.status, 'INSPECTING');

      const service = await this.catalog.getInspectionService(SERVICE_CODE[listing.category], tx);
      const templateId = await this.catalog.getLatestChecklistTemplateId(service.id, tx);
      if (!templateId) throw AppException.notFound('Không tìm thấy mẫu phiếu kiểm định');

      // §6.2: booking tự chốt phiên bản mới nhất và API chỉ trả chi tiết lịch.
      // Đọc hai đầu để bảo đảm cùng phiên bản tăng dần; nếu catalog đổi giữa chừng thì rollback cả lịch.
      const booking = await this.booking.create(sellerId, { ...input, serviceId: service.id }, tx);
      if (templateId !== (await this.catalog.getLatestChecklistTemplateId(service.id, tx))) {
        throw AppException.conflict(
          'CONFLICT',
          'Mẫu phiếu kiểm định vừa thay đổi, vui lòng đặt lại',
        );
      }

      // §6.5: chỉ chụp địa bàn, địa chỉ đầy đủ vẫn do booking quản lý.
      const { ward, district, city } = booking.addressSnapshot;
      const inspection = await this.resale.createInspection(
        {
          listingId,
          bookingId: booking.id,
          checklistTemplateId: templateId,
          itemSnapshot: itemSnapshot(listing),
          addressSnapshot: { ward: ward ?? null, district: district ?? null, city: city ?? null },
        },
        tx,
      );
      await this.resale.updateListing(
        listingId,
        {
          status: 'INSPECTING',
          currentInspectionId: inspection.id,
          serialKey: null,
          warrantyVerified: false,
          invoiceVerified: false,
          hiddenReason: null,
          publishedAt: null,
        },
        tx,
      );
      await this.history.record(
        {
          listingId,
          from: listing.status,
          to: 'INSPECTING',
          actorId: sellerId,
          reason: 'inspection_booked',
          bookingId: booking.id,
        },
        tx,
      );
      return { bookingId: booking.id };
    });
  }

  async technicianDetail(technicianId: string, bookingId: string): Promise<TechnicianInspection> {
    const inspection = await this.resale.findInspection(bookingId);
    const booking = inspection && (await this.bookingQuery.getChatContext(bookingId));
    // §7: KTV không được gán nhận cùng 404 như khi lượt kiểm định không tồn tại.
    if (!inspection || booking?.technicianId !== technicianId) {
      throw AppException.notFound('Không tìm thấy lượt kiểm định');
    }
    const { items } = await this.catalog.getChecklistTemplate(inspection.checklistTemplateId);
    return toTechnicianInspection(inspection, items);
  }

  async handleBookingStatus(bookingId: string, to: BookingStatus): Promise<void> {
    if (to !== 'COMPLETED' && to !== 'CANCELLED') return;
    await this.prisma.$transaction(async (tx) => {
      const reference = await this.resale.findInspection(bookingId, tx);
      if (!reference || !(await this.resale.lockListing(reference.listingId, null, tx))) return;
      const current = await this.resale.findInspection(bookingId, tx);
      // §5, §6.2: sau khi khóa tin, đối chiếu lượt hiện tại để bỏ qua giao trễ và giao lặp.
      if (
        !current ||
        current.listing.currentInspectionId !== current.id ||
        current.listing.status !== 'INSPECTING'
      )
        return;
      const listingId = current.listingId;

      if (to === 'CANCELLED') {
        assertListingTransition('INSPECTING', 'DRAFT');
        await this.resale.updateListing(
          listingId,
          { status: 'DRAFT', currentInspectionId: null },
          tx,
        );
        await this.history.record(
          {
            listingId,
            from: 'INSPECTING',
            to: 'DRAFT',
            actorId: null,
            reason: 'inspection_cancelled',
            bookingId,
          },
          tx,
        );
        return;
      }

      // §5: sự kiện COMPLETED của booking đi cùng PAID. Phiếu chưa nộp là lỗi cần relay giao lại.
      if (!current.grade || !current.submittedAt || !current.expiresAt) {
        throw AppException.conflict('BOOKING_GUARD_FAILED', 'Phiếu kiểm định chưa được nộp');
      }
      const status = canPublish(current.grade) ? 'READY' : 'BLOCKED';
      assertListingTransition('INSPECTING', status);

      // §6.3: đối chiếu giấy tờ với lời khai chụp lúc đặt; kết quả này không đổi xếp loại.
      const item = readItemSnapshot(current);
      const answers = new Map(inspectionResults(current).map(({ code, answer }) => [code, answer]));
      await this.resale.updateInspection(current.id, { issuedAt: new Date() }, tx);
      await this.resale.updateListing(
        listingId,
        {
          status,
          serialKey: current.serial ? serialKeyOf(item.brand, current.serial) : null,
          warrantyVerified: Boolean(item.warrantyUntil) && answers.get('papers.warranty') === 'OK',
          invoiceVerified: item.hasInvoice && answers.get('papers.invoice') === 'OK',
        },
        tx,
      );
      await this.history.record(
        {
          listingId,
          from: 'INSPECTING',
          to: status,
          actorId: null,
          reason: 'inspection_issued',
          bookingId,
        },
        tx,
      );
    });
  }
}
