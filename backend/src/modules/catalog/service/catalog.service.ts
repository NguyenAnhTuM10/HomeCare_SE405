import { Injectable } from '@nestjs/common';
import type {
  BookingOptionsResponse,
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

/**
 * Layer service của catalog (HC-17, PR #37): mỗi hàm là một use case đọc. Service điều phối:
 * repository lấy row -> (domain policy lọc) -> mapper dựng DTO. Không chứa SQL và không tự dựng DTO.
 * Được gọi bởi CatalogController và (qua index.ts) bởi quote HC-29. Gọi CatalogRepository.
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
}
