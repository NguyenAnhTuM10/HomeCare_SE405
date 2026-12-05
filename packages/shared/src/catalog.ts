/**
 * Hợp đồng catalog giữa server và app (HC-17, PR #37): schema zod cho query và kiểu DTO của
 * GET /services, /booking-options, /repair-options và POST /quotes (HC-29). Server (controller/mapper) và app cùng import file này,
 * nên đổi hình dạng response ở một chỗ thì cả hai phía báo lỗi biên dịch. Không chứa logic.
 */
import { z } from 'zod';
import { ServiceDomain } from './enums';

// Schema validate query. `.strict()`: tham số lạ bị từ chối (400) thay vì lặng lẽ bỏ qua.
/** `GET /services?domain=` — strict: unknown query params are rejected. */
export const listServicesQuerySchema = z
  .object({
    domain: z.enum(Object.values(ServiceDomain) as [ServiceDomain, ...ServiceDomain[]]).optional(),
  })
  .strict();
export type ListServicesQuery = z.infer<typeof listServicesQuerySchema>;

// Kiểu giảm giá: FIXED = trừ số tiền cố định (VND), PERCENT = trừ theo % (có trần `maxDiscount`).
// Với PERCENT, `value` là phần trăm NGUYÊN (10 = 10%), khác `warrantyRateBp` dùng điểm cơ bản.
export type DiscountType = 'FIXED' | 'PERCENT';

// Dịch vụ như app thấy. Giá `basePrice` là một phần của G (mục 3 spec); server vẫn tự tính lại khi đặt lịch.
/** Money is always Int VND. */
export interface ServiceView {
  id: string;
  code: string;
  domain: ServiceDomain;
  title: string;
  subtitle: string;
  description: string;
  includedAreas: string[];
  basePrice: number;
  durationMin: number;
  /** Typical arrival time, e.g. "30 phút" (repair services only) */
  responseLabel: string | null;
  /** Short demand badge, e.g. "Cao", "Định kỳ" */
  demandLabel: string | null;
}

export interface AddOnView {
  id: string;
  code: string;
  label: string;
  price: number;
}

/** Only what the app needs; usage counters and ids are never exposed. */
export interface VoucherView {
  code: string;
  discountType: DiscountType;
  value: number;
  maxDiscount: number | null;
  minOrder: number;
  endsAt: string;
}

// Dữ liệu cho màn đặt lịch: F + add-on + voucher. T = G + F - D do server tính, app chỉ hiển thị tham khảo.
export interface BookingOptionsResponse {
  /** Fixed platform service fee F, shown from the first quote */
  platformFee: number;
  addOns: AddOnView[];
  vouchers: VoucherView[];
}

// Một mức khẩn cấp của sửa chữa; `fee` là phụ phí cộng vào G (VND nguyên).
export interface RepairUrgencyView {
  id: string;
  code: string;
  label: string;
  fee: number;
  etaLabel: string;
}

// Dữ liệu cho màn sửa chữa. `rooms` chỉ là nhãn hiển thị, không cần id.
export interface RepairOptionsResponse {
  diagnosticFee: number;
  /** Warranty rate in basis points (800 = 8%) — integer to avoid float money maths */
  // Điểm cơ bản (1 bp = 0,01%): lưu số nguyên để tiền không dính sai số số thực.
  warrantyRateBp: number;
  warrantyDays: number;
  urgencyLevels: RepairUrgencyView[];
  rooms: string[];
}

// ---------------------------------------------------------------------------------------------------------------
// Báo giá phía server (HC-29): POST /quotes. Một công thức T = G + F - D cho mọi kênh (app, booking sau này).
// ---------------------------------------------------------------------------------------------------------------

// [QUAN TRỌNG] Schema `.strict()`: client chỉ được gửi ID và mã voucher. Gửi thêm `total`, `price`, `discount`...
// (bất kỳ trường tiền nào) sẽ bị từ chối 400 VALIDATION_FAILED, nên không thể "tự đặt giá" (quy tắc 2 của CLAUDE.md).
/** `POST /quotes` body. No money field exists here on purpose: the server computes every amount. */
export const quoteRequestSchema = z
  .object({
    serviceId: z.string().uuid(),
    // Mặc định [] để client vệ sinh không cần gửi; REPAIR gửi mảng khác rỗng sẽ bị domain từ chối.
    addOnIds: z.array(z.string().uuid()).default([]),
    // Chỉ REPAIR dùng (bắt buộc); CLEANING gửi thì bị từ chối ở domain.
    urgencyId: z.string().uuid().optional(),
    // Trim rồi mới đo độ dài: "   " thành rỗng và bị chặn, không lọt xuống DB tìm mã rỗng.
    voucherCode: z.string().trim().min(1).max(50).optional(),
  })
  .strict();
export type QuoteRequest = z.infer<typeof quoteRequestSchema>;

/** Loại dòng trong bảng kê giá; app dựa vào `kind` để chọn icon/kiểu hiển thị. */
export type QuoteLineKind = 'SERVICE' | 'ADD_ON' | 'DIAGNOSTIC_FEE' | 'PLATFORM_FEE' | 'DISCOUNT';

/** One row of the price breakdown. `amount` is negative only for DISCOUNT. */
export interface QuoteLine {
  kind: QuoteLineKind;
  label: string;
  amount: number;
}

/**
 * Kết quả báo giá. T = G + F - D, toàn bộ là Int VND.
 * `discount` là số dương (không âm tiền); dòng DISCOUNT trong `lines` mới mang dấu âm.
 * `note`: lời nhắc cho REPAIR (giá cuối do thợ báo tại nhà), CLEANING là null.
 */
export interface QuoteResponse {
  serviceId: string;
  domain: ServiceDomain;
  serviceAmount: number;
  platformFee: number;
  discount: number;
  total: number;
  voucherCode: string | null;
  lines: QuoteLine[];
  note: string | null;
}
