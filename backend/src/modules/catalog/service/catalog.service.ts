import { Injectable } from '@nestjs/common';
import { CatalogSettingKey } from '../../../generated/prisma/client';
import type {
  BookingChecklistResponse,
  BookingOptionsResponse,
  InspectionRepairCategory,
  QuoteRequest,
  QuoteResponse,
  RepairOptionsResponse,
  ServiceDomain,
  ServiceView,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { CatalogRepository } from '../repository/catalog.repository';
import {
  PricingSettings,
  toBookingOptions,
  toPricingSettings,
  toRepairOptions,
  toServiceView,
} from '../mapper/catalog.mapper';
import { isVoucherRedeemable } from '../domain/catalog.policy';
import { computeQuote, QuoteError } from '../domain/quote.calculator';

// Luồng nghiệp vụ mục 10: DB cũ chưa seed hoa hồng vẫn tính thu nhập với mức mặc định 20%.
const DEFAULT_COMMISSION_RATE_BP = 2_000;
// Spec resale §6.4: DB chưa seed khóa mới dùng mức mặc định được duyệt.
const DEFAULT_RESALE_LISTING_FEE = 10_000;

/**
 * Layer service của catalog (HC-17, HC-29, HC-33): CatalogController gọi các use case đọc và báo giá.
 * Booking gọi qua index.ts để báo giá, đọc tóm tắt một dịch vụ hoặc theo lô và giữ lượt voucher.
 * HC-57: payments đọc riêng hoa hồng. Service điều phối Repository, Policy và Mapper theo quy tắc 1.
 * HC-121: booking chọn phiên bản checklist lúc đặt và đọc lại đúng phiên bản đã lưu.
 */
/** Spring: @Service. Đường đi: CatalogController và các module khác → đây → domain (tính giá) → CatalogRepository. */
@Injectable()
export class CatalogService {
  // Spec resale §6.2: mã theo loại máy dành riêng cho sửa trong lượt kiểm định.
  async listRepairItems(tx?: DbClient, category?: InspectionRepairCategory) {
    const items = await this.repo.listRepairItems(tx);
    if (category) {
      const prefix = category.toLowerCase() + '.';
      return items.filter(({ code }) => code.startsWith(prefix));
    }
    return items.filter(({ code }) => !code.startsWith('washer.') && !code.startsWith('fridge.'));
  }
  constructor(private readonly repo: CatalogRepository) {}

  async releaseVoucher(code: string, tx: DbClient): Promise<void> {
    await this.repo.releaseVoucher(code, tx);
  }

  // Use case: danh sách dịch vụ đang bán, tùy chọn lọc theo nhóm.
  async listServices(domain?: ServiceDomain): Promise<ServiceView[]> {
    return (await this.repo.findActiveServices(domain)).map(toServiceView);
  }

  // Use case: một dịch vụ. Không có hoặc đã ngừng bán -> 404 CATALOG_SERVICE_NOT_FOUND (client rẽ nhánh theo `code`).
  async getService(id: string): Promise<ServiceView> {
    const row = await this.repo.findActiveServiceById(id);
    if (!row) {
      throw new AppException(
        'CATALOG_SERVICE_NOT_FOUND',
        'Không tìm thấy dịch vụ hoặc dịch vụ đã ngừng cung cấp',
        404,
      );
    }
    return toServiceView(row);
  }

  // Use case: tùy chọn đặt lịch. Ba truy vấn độc lập nên chạy song song (Promise.all). `now` tham số hóa để test.
  async getBookingOptions(now = new Date(), customerId?: string): Promise<BookingOptionsResponse> {
    const [settings, addOns, vouchers] = await Promise.all([
      this.getPricingSettings(),
      this.repo.findActiveAddOns(),
      this.repo.findVouchersInWindow(now, customerId),
    ]);
    // Repository đã lọc theo thời gian; domain policy lọc nốt luật còn lại (hết lượt dùng) trước khi ra app.
    return toBookingOptions(
      settings,
      addOns,
      vouchers.filter((v) => isVoucherRedeemable(v, now)),
    );
  }

  // Use case: tùy chọn sửa chữa (phí kiểm tra, bảo hành, mức khẩn cấp, phòng), cũng đọc song song.
  async getRepairOptions(): Promise<RepairOptionsResponse> {
    const [settings, urgencies, rooms] = await Promise.all([
      this.getPricingSettings(),
      this.repo.findActiveRepairUrgencies(),
      this.repo.findActiveRepairRooms(),
    ]);
    return toRepairOptions(settings, urgencies, rooms);
  }

  /** Fee/warranty inputs for the quote formula (HC-29). */
  async getPricingSettings(tx?: DbClient): Promise<PricingSettings> {
    return toPricingSettings(await this.repo.findSettings(tx));
  }

  // HC-57: hoa hồng chỉ ảnh hưởng thu nhập KTV, nên không thêm vào các khóa bắt buộc của báo giá.
  async getCommissionRateBp(tx?: DbClient): Promise<number> {
    const settings = await this.repo.findSettings(tx);
    return (
      settings.find(({ key }) => key === 'COMMISSION_RATE_BP')?.value ?? DEFAULT_COMMISSION_RATE_BP
    );
  }

  // Spec resale §6.4: đọc phí theo cấu hình trong cùng giao dịch nộp phiếu.
  async getResaleListingFee(tx?: DbClient): Promise<number> {
    const settings = await this.repo.findSettings(tx);
    return (
      settings.find(({ key }) => key === CatalogSettingKey.RESALE_LISTING_FEE)?.value ??
      DEFAULT_RESALE_LISTING_FEE
    );
  }

  // Spec resale §6.1: chỉ luồng đồ cũ biết mã; thiếu hoặc ngừng cung cấp đều trả 404.
  async getInspectionService(
    code: string,
    tx?: DbClient,
  ): Promise<{ id: string; title: string; basePrice: number; durationMin: number }> {
    const row = await this.repo.findActiveInspectionServiceByCode(code, tx);
    if (!row) {
      throw new AppException(
        'CATALOG_SERVICE_NOT_FOUND',
        'Không tìm thấy dịch vụ hoặc dịch vụ đã ngừng cung cấp',
        404,
      );
    }
    return row;
  }

  // Chi tiết booking dùng thông tin catalog ngay cả khi dịch vụ không còn nhận đặt (HC-33).
  getServiceSummary(id: string, tx?: DbClient) {
    return this.repo.getServiceSummary(id, tx);
  }

  // Danh sách booking đọc theo lô qua CatalogService để catalog giữ quyền truy vấn bảng dịch vụ.
  getServiceSummaries(ids: string[]) {
    return this.repo.getServiceSummaries(ids);
  }

  // Lấy ID trong giao dịch đặt lịch để booking lưu cố định phiên bản đã chọn.
  async getLatestChecklistTemplateId(serviceId: string, tx: DbClient): Promise<string | null> {
    const template = await this.repo.findLatestChecklistTemplate(serviceId, tx);
    return template?.id ?? null;
  }

  // Đọc theo ID đã lưu để lịch cũ vẫn giữ nội dung khi dịch vụ có phiên bản mới.
  async getChecklistTemplate(templateId: string): Promise<BookingChecklistResponse> {
    const { version, items } = await this.repo.getChecklistTemplate(templateId);
    return { templateId, version, items };
  }

  // BKG-2: báo giá đã kiểm voucher bằng Policy, còn giữ lượt phải xác nhận bằng kết quả UPDATE trong tx của booking.
  async reserveVoucher(code: string, now: Date, tx: DbClient, customerId?: string): Promise<void> {
    const updated = await this.repo.incrementVoucherUseIfAvailable(code, now, tx, customerId);
    if (updated === 0) {
      throw new AppException('VOUCHER_INVALID', 'Mã giảm giá không còn khả dụng', 400);
    }
  }

  async issueRefundVoucher(
    refundId: string,
    customerId: string,
    amount: number,
    now: Date,
    tx: DbClient,
  ) {
    const code = 'REFUND-' + refundId.toUpperCase();
    await this.repo.createRefundVoucher(code, customerId, amount, now, tx);
    return code;
  }

  /**
   * Use case báo giá (HC-29): điều phối đọc dữ liệu -> gọi công thức thuần -> đổi lỗi domain sang AppException.
   * [QUAN TRỌNG] Export qua `catalog/index.ts` để booking (HC-33) gọi lại ĐÚNG hàm này: một công thức cho mọi kênh.
   * Chỉ đọc. HTTP báo giá dùng client thường, còn booking truyền tx và mốc now của lần đặt lịch.
   */
  // Spec resale §6.1: chỉ caller nội bộ có thể bật báo giá kiểm định.
  async quote(
    input: QuoteRequest,
    now = new Date(),
    tx?: DbClient,
    customerId?: string,
    options?: { allowInspection?: boolean },
  ) {
    const addOnIds = input.addOnIds ?? [];
    // Các lần đọc độc lập nhau nên chạy song song. Bỏ qua truy vấn khi client không gửi phần đó.
    const [service, settings, addOns, urgency, voucher] = await Promise.all([
      this.repo.findActiveServiceById(input.serviceId, tx, options?.allowInspection),
      this.getPricingSettings(tx),
      addOnIds.length > 0 ? this.repo.findActiveAddOnsByIds(addOnIds, tx) : Promise.resolve([]),
      input.urgencyId
        ? this.repo.findActiveRepairUrgencyById(input.urgencyId, tx)
        : Promise.resolve(null),
      input.voucherCode
        ? this.repo.findVoucherByCode(input.voucherCode, tx, customerId)
        : Promise.resolve(null),
    ]);
    // Cùng cách với getService: không có hoặc đã ngừng bán -> 404.
    if (!service) {
      throw new AppException(
        'CATALOG_SERVICE_NOT_FOUND',
        'Không tìm thấy dịch vụ hoặc dịch vụ đã ngừng cung cấp',
        404,
      );
    }
    try {
      const response: QuoteResponse = computeQuote({
        service,
        requestedAddOnIds: addOnIds,
        foundAddOns: addOns,
        requestedUrgencyId: input.urgencyId,
        foundUrgency: urgency,
        settings,
        requestedVoucherCode: input.voucherCode,
        foundVoucher: voucher,
        now,
      });
      // HC-33: thời lượng và giá từng add-on đến từ đúng các dòng dùng để tính báo giá (mục 3, 5.1).
      return {
        ...response,
        booking: {
          emergency: urgency?.code === 'emergency',
          service: { id: service.id, title: service.title, domain: service.domain },
          durationMin: service.durationMin,
          addOns: addOns.map(({ id, price }) => ({ addOnId: id, price })),
        },
      };
    } catch (error) {
      // Domain không biết HTTP: lỗi nghiệp vụ của nó đều là "yêu cầu không hợp lệ" -> 400 với code giữ nguyên.
      if (error instanceof QuoteError) throw new AppException(error.code, error.message, 400);
      throw error;
    }
  }
}
