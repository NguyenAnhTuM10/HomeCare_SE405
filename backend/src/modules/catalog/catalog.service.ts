import { Injectable } from '@nestjs/common';
import type {
  BookingOptionsResponse,
  RepairOptionsResponse,
  ServiceDomain,
  ServiceView,
} from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';
import { CatalogRepository } from './catalog.repository';
import {
  PricingSettings,
  toBookingOptions,
  toPricingSettings,
  toRepairOptions,
  toServiceView,
} from './catalog.mapper';
import { isVoucherRedeemable } from './catalog.policy';

/**
 * Read use cases of the catalog. Other modules (quote/booking) call this service
 * through `index.ts`; they never read catalog tables themselves.
 */
@Injectable()
export class CatalogService {
  constructor(private readonly repo: CatalogRepository) {}

  async listServices(domain?: ServiceDomain): Promise<ServiceView[]> {
    return (await this.repo.findActiveServices(domain)).map(toServiceView);
  }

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

  async getBookingOptions(now = new Date()): Promise<BookingOptionsResponse> {
    const [settings, addOns, vouchers] = await Promise.all([
      this.getPricingSettings(),
      this.repo.findActiveAddOns(),
      this.repo.findVouchersInWindow(now),
    ]);
    return toBookingOptions(
      settings,
      addOns,
      vouchers.filter((v) => isVoucherRedeemable(v, now)),
    );
  }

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
