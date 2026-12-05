import type {
  AddOnView,
  BookingOptionsResponse,
  RepairOptionsResponse,
  RepairUrgencyView,
  ServiceView,
  VoucherView,
} from '@homecare/shared';
import type {
  AddOn,
  CatalogSetting,
  RepairRoom,
  RepairUrgency,
  Service,
  Voucher,
} from '../../../generated/prisma/client';

/**
 * Layer mapper của catalog (HC-17, PR #37): chuyển dòng Prisma (row) thành DTO gửi cho app (Mapper pattern).
 * Hàm thuần, không DB. Được CatalogService gọi sau khi repository trả row.
 * Whitelist: chỉ trường được liệt kê mới ra khỏi server, nên thêm cột mới vào DB không tự lộ ra API.
 */

/** Pure row -> app DTO functions. Anything not listed here never leaves the server. */

export const toServiceView = (row: Service): ServiceView => ({
  id: row.id,
  code: row.code,
  domain: row.domain,
  title: row.title,
  subtitle: row.subtitle,
  description: row.description,
  includedAreas: row.includedAreas,
  basePrice: row.basePrice,
  durationMin: row.durationMin,
  responseLabel: row.responseLabel,
  demandLabel: row.demandLabel,
});

export const toAddOnView = (row: AddOn): AddOnView => ({
  id: row.id,
  code: row.code,
  label: row.label,
  price: row.price,
});

// Cố ý KHÔNG đưa `id`, `usedCount`, `usageLimit` ra ngoài: app không cần, và lộ số lượt đã dùng/còn lại giúp
// người ngoài đoán mức độ phổ biến của mã hoặc dò mã gần hết. Server vẫn tự kiểm lượt khi áp voucher (D).
export const toVoucherView = (row: Voucher): VoucherView => ({
  code: row.code,
  discountType: row.discountType,
  value: row.value,
  maxDiscount: row.maxDiscount,
  minOrder: row.minOrder,
  endsAt: row.endsAt.toISOString(),
});

export const toRepairUrgencyView = (row: RepairUrgency): RepairUrgencyView => ({
  id: row.id,
  code: row.code,
  label: row.label,
  fee: row.fee,
  etaLabel: row.etaLabel,
});

/**
 * Typed view over the key/value settings table.
 * Giá trị cấu hình theo docs/specs/luong-nghiep-vu.md mục 10 (phí dịch vụ F = 15.000đ, bảo hành 7 ngày mặc định
 * đề xuất; seed đang dùng 14 ngày khớp mock). `repairWarrantyRateBp` là điểm cơ bản (basis point: 800 = 8%)
 * kiểu số nguyên, để tính tiền bằng phép nhân/chia số nguyên, tránh sai số số thực (0.08 * giá).
 */
export interface PricingSettings {
  platformFee: number;
  repairDiagnosticFee: number;
  repairWarrantyRateBp: number;
  repairWarrantyDays: number;
}

export const toPricingSettings = (rows: CatalogSetting[]): PricingSettings => {
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  // Thiếu một khóa cấu hình = lỗi triển khai (chưa seed), phải nổ to thay vì lặng lẽ dùng 0 và báo giá sai.
  const required = (key: CatalogSetting['key']): number => {
    const value = byKey.get(key);
    if (value === undefined) throw new Error(`Catalog setting ${key} is missing; run the seed`);
    return value;
  };
  return {
    platformFee: required('PLATFORM_FEE'),
    repairDiagnosticFee: required('REPAIR_DIAGNOSTIC_FEE'),
    repairWarrantyRateBp: required('REPAIR_WARRANTY_RATE_BP'),
    repairWarrantyDays: required('REPAIR_WARRANTY_DAYS'),
  };
};

// Gói dữ liệu cho màn đặt lịch: F (phí sàn, mục 3 của spec) + add-on (vào G) + voucher (tạo D).
export const toBookingOptions = (
  settings: PricingSettings,
  addOns: AddOn[],
  vouchers: Voucher[],
): BookingOptionsResponse => ({
  platformFee: settings.platformFee,
  addOns: addOns.map(toAddOnView),
  vouchers: vouchers.map(toVoucherView),
});

// Gói dữ liệu cho màn sửa chữa: phí kiểm tra (vào G), bảo hành, mức khẩn cấp và phòng (chỉ gửi nhãn).
export const toRepairOptions = (
  settings: PricingSettings,
  urgencies: RepairUrgency[],
  rooms: RepairRoom[],
): RepairOptionsResponse => ({
  diagnosticFee: settings.repairDiagnosticFee,
  warrantyRateBp: settings.repairWarrantyRateBp,
  warrantyDays: settings.repairWarrantyDays,
  urgencyLevels: urgencies.map(toRepairUrgencyView),
  rooms: rooms.map((r) => r.label),
});
