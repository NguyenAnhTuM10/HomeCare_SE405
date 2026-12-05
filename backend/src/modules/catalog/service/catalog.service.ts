import { Injectable } from '@nestjs/common';
import type {
  BookingOptionsResponse,
  QuoteRequest,
  QuoteResponse,
  RepairOptionsResponse,
  ServiceDomain,
  ServiceView,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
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

/**
 * Layer service của catalog (HC-17, PR #37): mỗi hàm là một use case đọc. Service điều phối:
 * repository lấy row -> (domain policy lọc) -> mapper dựng DTO. Không chứa SQL và không tự dựng DTO.
 * Được gọi bởi CatalogController và (qua index.ts) bởi booking HC-33. Gọi CatalogRepository và domain/quote.calculator.
 * HC-29: thêm use case `quote` (báo giá phía server).
 *
 * Read use cases of the catalog. Other modules (quote/booking) call this service
 * through `index.ts`; they never read catalog tables themselves.
 */
@Injectable()
export class CatalogService {
  constructor(private readonly repo: CatalogRepository) {}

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
  async getBookingOptions(now = new Date()): Promise<BookingOptionsResponse> {
    const [settings, addOns, vouchers] = await Promise.all([
      this.getPricingSettings(),
      this.repo.findActiveAddOns(),
      this.repo.findVouchersInWindow(now),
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
  async getPricingSettings(): Promise<PricingSettings> {
    return toPricingSettings(await this.repo.findSettings());
  }

  /**
   * Use case báo giá (HC-29): điều phối đọc dữ liệu -> gọi công thức thuần -> đổi lỗi domain sang AppException.
   * [QUAN TRỌNG] Export qua `catalog/index.ts` để booking (HC-33) gọi lại ĐÚNG hàm này: một công thức cho mọi kênh.
   * Không ghi DB, không giữ lượt voucher (việc của tạo booking), nên không cần transaction/outbox/Idempotency-Key.
   * `now` tham số hóa để test cố định thời gian.
   */
  async quote(input: QuoteRequest, now = new Date()): Promise<QuoteResponse> {
    const addOnIds = input.addOnIds ?? [];
    // Các lần đọc độc lập nhau nên chạy song song. Bỏ qua truy vấn khi client không gửi phần đó.
    const [service, settings, addOns, urgency, voucher] = await Promise.all([
      this.repo.findActiveServiceById(input.serviceId),
      this.getPricingSettings(),
      addOnIds.length > 0 ? this.repo.findActiveAddOnsByIds(addOnIds) : Promise.resolve([]),
      input.urgencyId
        ? this.repo.findActiveRepairUrgencyById(input.urgencyId)
        : Promise.resolve(null),
      input.voucherCode ? this.repo.findVoucherByCode(input.voucherCode) : Promise.resolve(null),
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
      return computeQuote({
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
    } catch (error) {
      // Domain không biết HTTP: lỗi nghiệp vụ của nó đều là "yêu cầu không hợp lệ" -> 400 với code giữ nguyên.
      if (error instanceof QuoteError) throw new AppException(error.code, error.message, 400);
      throw error;
    }
  }
}
