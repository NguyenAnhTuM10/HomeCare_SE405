/**
 * Layer service: đặt lịch theo hồ sơ và phát hành phiếu khi booking kết thúc (spec §4.1, §5, §6.2).
 * Controller gọi lúc đặt; listener worker gọi sau khi trạng thái booking đã commit.
 * Controller KTV nộp phiếu, workflow KTV kiểm phiếu trước khi báo xong (§6.1–§6.4).
 * Spring: @Service. Đường đi: controller hoặc listener → đây → `booking` (lịch, tiền) và ResaleRepository (phiếu,
 * tin).
 */
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  RESALE_INSPECTED_CATEGORIES,
  type BookingStatus,
  type BookResaleInspectionInput,
  type BookResaleInspectionResponse,
  type InspectedCategory,
  isInspectedCategory,
  type ResaleOption,
  type SubmitInspectionReportInput,
  type SubmitInspectionReportResponse,
  type TechnicianInspection,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { BookingInspectionService, BookingQueryService } from '../../booking';
import { CatalogService } from '../../catalog';
import { getAssignedInspectionBooking, missingInspection } from './inspection-access';
import {
  REPORT_TTL_MS,
  assertInspectionResults,
  canPublish,
  gradeInspection,
} from '../domain/inspection-grade';
import { assertListingTransition } from '../domain/listing.state';
import { serialKeyOf } from '../domain/serial-key';
import {
  inspectionResults,
  itemSnapshot,
  readItemSnapshot,
  toTechnicianInspection,
} from '../mapper/resale.mapper';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleAccessService } from './resale-access.service';
import { ResaleHistoryService } from './resale-history.service';
import { ResaleOfferService } from './resale-offer.service';
import {
  ResalePhotoService,
  deferPhotoError,
  type InspectionPhotoScope,
} from './resale-photo.service';

const publicArea = z.object({
  ward: z.string().nullish(),
  district: z.string().nullish(),
  city: z.string().nullish(),
});

const SERVICE_CODE: Record<InspectedCategory, string> = {
  WASHER: 'inspection-washer',
  FRIDGE: 'inspection-fridge',
  AIRCON: 'inspection-aircon',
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
    private readonly photos: ResalePhotoService,
    private readonly offers: ResaleOfferService,
    private readonly access: ResaleAccessService,
  ) {}

  async options(): Promise<ResaleOption[]> {
    // §6.4: hiển thị phí cấu hình trước khi đặt, booking vẫn tự tính tiền từ catalog.
    const [settings, listingFee, ...services] = await Promise.all([
      this.catalog.getPricingSettings(),
      this.catalog.getResaleListingFee(),
      ...RESALE_INSPECTED_CATEGORIES.map((category) =>
        this.catalog.getInspectionService(SERVICE_CODE[category]),
      ),
    ]);
    return RESALE_INSPECTED_CATEGORIES.map((category, index) => ({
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
      await this.access.assertAllowed(sellerId, tx);
      // §6.7: khóa tin trước khi tạo lịch; yêu cầu khác key phải đọc lại trạng thái sau khóa.
      const missing = () => AppException.notFound('Không tìm thấy tin đăng');
      if (!(await this.resale.lockListing(listingId, sellerId, tx))) throw missing();
      const listing = await this.resale.findOwnedById(listingId, sellerId, tx);
      if (!listing) throw missing();
      if (
        !isInspectedCategory(listing.category) ||
        listing.soldAt ||
        (listing.heldUntil && listing.heldUntil > new Date())
      )
        throw AppException.conflict('RESALE_INVALID_TRANSITION', 'Tin này không thể đặt kiểm định');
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
          ward: null,
          district: null,
          city: null,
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
    const inspection = await this.technicianInspection(technicianId, bookingId);
    const { items } = await this.catalog.getChecklistTemplate(inspection.checklistTemplateId);
    const detail = toTechnicianInspection(inspection, items);
    if (!detail.canQuote) return detail;

    // §6.2: KTV chỉ được báo giá khi đang làm và lịch chưa từng có báo giá, kể cả đã từ chối.
    const booking = await this.bookingQuery.getChatContext(bookingId);
    const active = booking?.technicianId === technicianId && booking.status === 'IN_PROGRESS';
    const onsite = active
      ? await this.bookingQuery.onsite(bookingId, false, undefined, this.prisma, true)
      : null;
    return { ...detail, canQuote: onsite !== null && onsite.quote === null };
  }

  private async technicianInspection(technicianId: string, bookingId: string) {
    const inspection = await this.resale.findInspection(bookingId);
    const booking = inspection && (await this.bookingQuery.getChatContext(bookingId));
    // §7: KTV không được gán nhận cùng 404 như khi lượt kiểm định không tồn tại.
    if (!inspection || booking?.technicianId !== technicianId) {
      throw missingInspection();
    }
    return inspection;
  }

  async uploadInspectionPhoto(technicianId: string, bookingId: string, bytes?: Buffer) {
    // §6.2: chốt giai đoạn cùng phân công, nhả khóa trước khi xử lý JPEG và ghi kho.
    const scope = await this.prisma.$transaction(async (tx): Promise<InspectionPhotoScope> => {
      // §7: kiểm phân công trước khi xin khóa lịch, rồi xác nhận lại dưới khóa.
      await getAssignedInspectionBooking(this.bookingQuery, bookingId, technicianId, tx, false);
      const booking = await getAssignedInspectionBooking(
        this.bookingQuery,
        bookingId,
        technicianId,
        tx,
        true,
      );
      const report = await this.resale.findInspection(bookingId, tx);
      if (!report) throw missingInspection();
      // §6.7: kiểm khóa tài khoản dưới khóa lịch trước khi cấp phạm vi ảnh.
      await this.access.assertAccountActive(technicianId, tx);
      if (
        booking.status === 'IN_PROGRESS' &&
        report.submittedAt &&
        report.grade === 'FAILED' &&
        !report.recheckedAt
      ) {
        const quote = await this.booking.getApprovedQuote(bookingId, tx);
        if (quote && !quote.voidedAt)
          return { kind: 'recheck', bookingId: report.bookingId, quoteId: quote.id };
      }
      return { kind: 'label', bookingId: report.bookingId };
    });
    return this.photos.uploadInspectionPhoto(scope, bytes);
  }

  async hasReport(bookingId: string, tx: DbClient): Promise<boolean> {
    // §6.1: workflow đã khóa booking, nên lần đọc này nhất quán với nộp phiếu.
    const inspection = await this.resale.findInspection(bookingId, tx);
    if (!inspection?.submittedAt || !inspection.grade) return false;
    // §6.2: báo giá chờ do booking chặn; giá đã duyệt phải có lần kiểm lại gắn đúng báo giá.
    const quote = await this.booking.getApprovedQuote(bookingId, tx);
    return !quote || Boolean(inspection.recheckedAt && inspection.repairQuoteId === quote.id);
  }

  async submitReport(
    technicianId: string,
    bookingId: string,
    input: SubmitInspectionReportInput,
  ): Promise<SubmitInspectionReportResponse> {
    const { results, serial, labelPhotoKey } = input;
    const checkReport = async (tx?: DbClient) => {
      const booking = await getAssignedInspectionBooking(
        this.bookingQuery,
        bookingId,
        technicianId,
        tx ?? this.prisma,
        !!tx,
      );
      const inspection = await this.resale.findInspection(booking.bookingId, tx);
      if (!inspection) throw missingInspection();
      if (booking.status !== 'IN_PROGRESS')
        throw AppException.conflict(
          'BOOKING_INVALID_TRANSITION',
          'Lịch kiểm định chưa ở trạng thái thực hiện',
        );
      if (inspection.submittedAt)
        throw AppException.conflict('RESALE_REPORT_EXISTS', 'Phiếu kiểm định đã được nộp');

      return { booking, inspection };
    };

    // §6.2: mẫu đã chốt lúc đặt nên chỉ đọc một lần, ngoài giao dịch ghi.
    const prepared = await checkReport();
    const template = await this.catalog.getChecklistTemplate(
      prepared.inspection.checklistTemplateId,
    );
    // §6.2: chấm theo mẫu đã chốt, chỉ lưu serial khi KTV đọc được trên nhãn.
    assertInspectionResults(template.items, results);
    const serialRead = results.some(
      ({ code, answer }) => code === 'identity.serial' && answer === 'OK',
    );
    if (serialRead !== (serial !== undefined))
      throw new AppException(
        'VALIDATION_FAILED',
        serialRead
          ? 'Vui lòng nhập serial đã đọc trên nhãn máy'
          : 'Chỉ nhập serial khi đọc được nhãn máy',
        400,
      );

    const photoError = await this.photos
      .assertLabelPhotoUploaded(prepared.booking.bookingId, labelPhotoKey)
      .catch(deferPhotoError);
    return this.prisma.$transaction(async (tx) => {
      // §6.7: phân công hoặc phiếu có thể đã đổi trong lúc chờ kho.
      const { booking, inspection } = await checkReport(tx);
      await this.access.assertAccountActive(technicianId, tx);
      if (photoError) throw photoError;
      const grade = gradeInspection(results);
      const publishable = canPublish(grade);
      const submittedAt = new Date();

      // §6.4: cộng phí vào hóa đơn và lưu phiếu trong cùng giao dịch, dưới cùng khóa booking.
      const listingFee =
        publishable && inspection.listingFee === 0
          ? await this.booking.addListingFee(booking.bookingId, tx)
          : inspection.listingFee;
      await this.resale.updateInspection(
        inspection.id,
        {
          technicianId,
          results,
          serial: serial ?? null,
          labelPhotoKey,
          grade,
          submittedAt,
          expiresAt: new Date(submittedAt.getTime() + REPORT_TTL_MS),
          listingFee,
        },
        tx,
      );
      await this.history.recordReport(
        { inspectionId: inspection.id, bookingId: booking.bookingId, technicianId, grade },
        tx,
      );
      const { total } = await this.bookingQuery.getPaymentContext(
        booking.bookingId,
        booking.customerId,
        tx,
      );
      return { grade, canPublish: publishable, listingFee, total };
    });
  }

  // §6.1: khách khiếu nại lịch kiểm định thì tin tạm treo. Id khiếu nại là UUID v7 (tăng theo thời gian) nên so
  // id là biết sự kiện cũ hay giao trùng, kể cả khi `opened` tới sau `resolved`.
  async handleDisputeOpened(bookingId: string, disputeId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const inspection = await this.lockInspection(bookingId, tx);
      if (!inspection || (inspection.disputeId && disputeId <= inspection.disputeId)) return;
      await this.resale.updateInspection(inspection.id, { disputeId, disputeOpen: true }, tx);
      // §6.9: khiếu nại của lượt cũ không ảnh hưởng đề nghị của phiếu hiện tại.
      if (inspection.listing.currentInspectionId === inspection.id)
        await this.offers.closeForListing(inspection.listingId, tx);
    });
  }

  // §6.1: admin xử lý xong, dù hoàn tiền hay bác, thì gỡ treo.
  async handleDisputeResolved(bookingId: string, disputeId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const inspection = await this.lockInspection(bookingId, tx);
      if (!inspection || (inspection.disputeId && disputeId < inspection.disputeId)) return;
      await this.resale.updateInspection(inspection.id, { disputeId, disputeOpen: false }, tx);
    });
  }

  // §6.1: hoàn hết phí nghĩa là HomeCare công nhận lượt kiểm định không có giá trị, nên phiếu mất hiệu lực và
  // người bán phải kiểm định lại. Hoàn một phần chỉ là bù đắp, phiếu vẫn dùng được.
  async handleFullRefund(bookingId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const inspection = await this.lockInspection(bookingId, tx);
      if (inspection) await this.invalidateInspection(inspection, tx);
    });
  }

  // §6.1, §6.6: hoàn hết và quyết định của admin dùng chung bước vô hiệu dưới khóa tin.
  async invalidateInspection(
    inspection: NonNullable<Awaited<ReturnType<ResaleRepository['findInspection']>>>,
    tx: DbClient,
  ): Promise<void> {
    if (inspection.invalidatedAt) return;
    await this.resale.updateInspection(inspection.id, { invalidatedAt: new Date() }, tx);

    const { listing } = inspection;
    // Lượt cũ hoặc phiếu chưa phát hành: chỉ đánh dấu phiếu, không đụng trạng thái tin.
    if (listing.currentInspectionId !== inspection.id || listing.status === 'INSPECTING') return;
    await this.offers.closeForListing(listing.id, tx);
    const to = listing.status === 'PUBLISHED' ? 'HIDDEN' : 'DRAFT';
    assertListingTransition(listing.status, to);
    await this.resale.updateListing(
      listing.id,
      {
        status: to,
        hiddenReason: to === 'HIDDEN' ? 'EXPIRED' : null,
        currentInspectionId: null,
        serialKey: null,
        warrantyVerified: false,
        invoiceVerified: false,
      },
      tx,
    );
    await this.history.record(
      {
        listingId: listing.id,
        from: listing.status,
        to,
        actorId: null,
        reason: 'inspection_invalidated',
        bookingId: inspection.bookingId,
      },
      tx,
    );
  }

  // §6.7: khóa tin rồi đọc lại, để việc treo và vô hiệu không chen vào giữa lệnh đăng của người bán.
  private async lockInspection(bookingId: string, tx: DbClient) {
    const reference = await this.resale.findInspection(bookingId, tx);
    if (!reference || !(await this.resale.lockListing(reference.listingId, null, tx))) return null;
    return this.resale.findInspection(bookingId, tx);
  }

  async handleBookingStatus(bookingId: string, to: BookingStatus): Promise<void> {
    if (to !== 'COMPLETED' && to !== 'CANCELLED') return;
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockInspection(bookingId, tx);
      // §5, §6.2: sau khi khóa tin, đối chiếu lượt hiện tại để bỏ qua giao trễ và giao lặp.
      if (
        !current ||
        current.listing.currentInspectionId !== current.id ||
        current.listing.status !== 'INSPECTING'
      )
        return;
      const listingId = current.listingId;

      // Hủy lịch, hoặc phiếu đã bị vô hiệu trước khi sự kiện hoàn tất tới nơi (§6.1): trả tin về nháp.
      if (to === 'CANCELLED' || current.invalidatedAt) {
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
            reason: to === 'CANCELLED' ? 'inspection_cancelled' : 'inspection_invalidated',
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

      // §6.5: chỉ đưa địa bàn của phiếu hiện tại vào cột dùng cho lọc tin.
      const { ward, district, city } = publicArea.parse(current.addressSnapshot);
      // §6.3: đối chiếu giấy tờ với lời khai chụp lúc đặt; kết quả này không đổi xếp loại.
      const item = readItemSnapshot(current);
      const answers = new Map(inspectionResults(current).map(({ code, answer }) => [code, answer]));
      await this.resale.updateInspection(current.id, { issuedAt: new Date() }, tx);
      await this.resale.updateListing(
        listingId,
        {
          status,
          ward: ward ?? null,
          district: district ?? null,
          city: city ?? null,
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
