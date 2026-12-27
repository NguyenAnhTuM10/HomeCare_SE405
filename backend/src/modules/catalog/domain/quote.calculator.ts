/**
 * Layer domain của catalog (HC-29): công thức báo giá THUẦN, một công thức duy nhất cho mọi kênh.
 * Pattern: Pure domain function (không DB, không Nest, không đọc đồng hồ: `now` được truyền vào) + Strategy
 * (cách tính G khác nhau theo nhóm dịch vụ) + Policy tái sử dụng (`isVoucherRedeemable` của catalog.policy).
 * Được gọi bởi CatalogService.quote (và sau này booking HC-33 qua service). Không gọi ai ngoài catalog.policy.
 *
 * Về lỗi: domain KHÔNG import Nest/AppException (giữ giống catalog.policy). Nó ném `QuoteError` mang `code`
 * ổn định; CatalogService đổi sang AppException 400 khi ra HTTP. Nhờ vậy unit test không cần framework.
 */
import type { QuoteLine, QuoteResponse, ServiceDomain } from '@homecare/shared';
import { isVoucherRedeemable } from './catalog.policy';

/** Mã lỗi domain; trùng tên với ErrorCode trong packages/shared để service ánh xạ 1-1. */
export type QuoteErrorCode =
  'VOUCHER_INVALID' | 'QUOTE_OPTION_INVALID' | 'QUOTE_DOMAIN_UNSUPPORTED';

/** Lỗi nghiệp vụ của báo giá. `message` là tiếng Việt, hiển thị được cho người dùng. */
export class QuoteError extends Error {
  constructor(
    readonly code: QuoteErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'QuoteError';
  }
}

/** Các trường của dịch vụ mà công thức cần (structural, domain không phụ thuộc Prisma). */
export interface QuoteService {
  id: string;
  domain: ServiceDomain;
  title: string;
  basePrice: number;
}

export interface QuoteAddOn {
  id: string;
  label: string;
  price: number;
}

export interface QuoteUrgency {
  id: string;
  label: string;
  fee: number;
}

/** Voucher như công thức cần; cùng các trường với VoucherLimits của catalog.policy. */
export interface QuoteVoucher {
  code: string;
  discountType: 'FIXED' | 'PERCENT';
  value: number;
  maxDiscount: number | null;
  minOrder: number;
  startsAt: Date;
  endsAt: Date;
  usageLimit: number | null;
  usedCount: number;
}

export interface QuoteInput {
  service: QuoteService;
  /** Id add-on client yêu cầu (để phát hiện trùng) và các add-on ĐANG BÁN tìm thấy trong DB. */
  requestedAddOnIds: string[];
  foundAddOns: QuoteAddOn[];
  /** Id mức khẩn client yêu cầu (nếu có) và dòng đang bán tìm thấy (null = không tồn tại/đã tắt). */
  requestedUrgencyId?: string;
  foundUrgency: QuoteUrgency | null;
  settings: { platformFee: number };
  /** Mã client gửi (đã trim) và voucher tìm được theo mã đó; có mã mà không tìm thấy = null. */
  requestedVoucherCode?: string;
  foundVoucher: QuoteVoucher | null;
  now: Date;
}

/** Phần G (tiền dịch vụ) do một strategy trả về, kèm các dòng kê và ghi chú. */
interface ServiceAmount {
  amount: number;
  lines: QuoteLine[];
  note: string | null;
}

const optionInvalid = (message: string) => new QuoteError('QUOTE_OPTION_INVALID', message);

/** Strategy VỆ SINH: G = giá gói + tổng giá add-on đã chọn. Không nhận mức khẩn. */
function cleaningServiceAmount(input: QuoteInput): ServiceAmount {
  if (input.requestedUrgencyId !== undefined) {
    throw optionInvalid('Dịch vụ vệ sinh không có mức khẩn cấp');
  }
  // Trùng id -> từ chối (không lặng lẽ gộp), để một add-on không bị tính hai lần hay bị bỏ sót.
  const unique = new Set(input.requestedAddOnIds);
  if (unique.size !== input.requestedAddOnIds.length) {
    throw optionInvalid('Danh sách add-on bị trùng');
  }
  // Thiếu = id không tồn tại hoặc add-on đã tắt (repository chỉ trả add-on đang bán).
  if (input.foundAddOns.length !== unique.size) {
    throw optionInvalid('Có add-on không tồn tại hoặc đã ngừng cung cấp');
  }
  const lines: QuoteLine[] = [
    { kind: 'SERVICE', label: input.service.title, amount: input.service.basePrice },
    ...input.foundAddOns.map((a): QuoteLine => ({
      kind: 'ADD_ON',
      label: a.label,
      amount: a.price,
    })),
  ];
  return { amount: sum(lines), lines, note: null };
}

/**
 * Strategy SỬA CHỮA: G = giá niêm yết của dịch vụ + phí mức khẩn, chốt ngay lúc đặt (chủ dự án chốt 27/12/2026).
 * Thợ không báo giá thêm tại nhà, nên khách biết đúng số tiền và trả trước được.
 */
function repairServiceAmount(input: QuoteInput): ServiceAmount {
  if (input.requestedAddOnIds.length > 0) {
    throw optionInvalid('Dịch vụ sửa chữa không có add-on');
  }
  if (input.requestedUrgencyId === undefined) {
    throw optionInvalid('Vui lòng chọn mức khẩn cấp cho dịch vụ sửa chữa');
  }
  if (input.foundUrgency === null) {
    throw optionInvalid('Mức khẩn cấp không tồn tại hoặc đã ngừng áp dụng');
  }
  const { service, foundUrgency } = input;
  const lines: QuoteLine[] = [{ kind: 'SERVICE', label: service.title, amount: service.basePrice }];
  if (foundUrgency.fee > 0) {
    lines.push({
      kind: 'URGENCY_FEE',
      label: `Phí ${foundUrgency.label.toLowerCase()}`,
      amount: foundUrgency.fee,
    });
  }
  return { amount: sum(lines), lines, note: 'Giá cố định, thợ không thu thêm khi tới nhà' };
}

// Spec resale §6.1, §6.4: G của kiểm định là giá gốc, không có mức khẩn hoặc add-on.
function inspectionServiceAmount(input: QuoteInput): ServiceAmount {
  if (input.requestedUrgencyId !== undefined || input.requestedAddOnIds.length > 0) {
    throw optionInvalid('Dịch vụ kiểm định không có mức khẩn cấp hoặc dịch vụ bổ sung');
  }
  const { basePrice, title } = input.service;
  return {
    amount: basePrice,
    lines: [{ kind: 'SERVICE', label: title, amount: basePrice }],
    note: null,
  };
}

// [GoF: Strategy] Họ thuật toán = cách tính G theo nhóm dịch vụ. Context = `computeQuote` (chọn strategy
// theo `input.service.domain` rồi gọi); ConcreteStrategy = `cleaningServiceAmount`, `repairServiceAmount`
// và `inspectionServiceAmount`.
// Vì sao: thêm nhóm dịch vụ chỉ thêm một hàm + một dòng map, không sửa `computeQuote`.
// [QUAN TRỌNG] Strategy pattern: mỗi nhóm dịch vụ một hàm tính G. Thêm nhóm mới = thêm một dòng ở đây,
// không sửa computeQuote. Nhóm không có trong map (APPLIANCE, spec chưa định nghĩa giá) bị từ chối thay vì
// tự bịa công thức.
const serviceAmountStrategies: Partial<
  Record<ServiceDomain, (input: QuoteInput) => ServiceAmount>
> = {
  CLEANING: cleaningServiceAmount,
  REPAIR: repairServiceAmount,
  INSPECTION: inspectionServiceAmount,
};

const sum = (lines: QuoteLine[]): number => lines.reduce((total, line) => total + line.amount, 0);

/** Giải thích VÌ SAO voucher không dùng được (chỉ để chọn thông báo; quyết định đã do isVoucherRedeemable). */
function explainUnredeemable(voucher: QuoteVoucher, now: Date): string {
  if (now < voucher.startsAt) return 'Mã giảm giá chưa đến thời gian áp dụng';
  if (now >= voucher.endsAt) return 'Mã giảm giá đã hết hạn';
  return 'Mã giảm giá đã hết lượt sử dụng';
}

/**
 * Tính D (giảm giá, do sàn tài trợ) trên G.
 * - Voucher không hợp lệ (không có, hết hạn, hết lượt, chưa đạt minOrder) -> ném VOUCHER_INVALID, KHÔNG bỏ qua.
 * - PERCENT: floor(G * value / 100) rồi chặn bởi maxDiscount; FIXED: value.
 * - Luôn 0 <= D <= G.
 */
export function computeDiscount(
  voucher: QuoteVoucher | null,
  serviceAmount: number,
  now: Date,
): number {
  // [QUAN TRỌNG] Từ chối voucher không hợp lệ thay vì lặng lẽ bỏ qua (lỗi của prototype cũ: khách tưởng
  // đã giảm nhưng không được giảm). Gọi hàm này nghĩa là khách CÓ nhập mã.
  if (voucher === null) throw new QuoteError('VOUCHER_INVALID', 'Mã giảm giá không tồn tại');
  // Tái sử dụng Policy đã có, không viết lại luật cửa sổ thời gian/lượt dùng.
  if (!isVoucherRedeemable(voucher, now)) {
    throw new QuoteError('VOUCHER_INVALID', explainUnredeemable(voucher, now));
  }
  if (serviceAmount < voucher.minOrder) {
    throw new QuoteError(
      'VOUCHER_INVALID',
      'Đơn hàng chưa đạt giá trị tối thiểu để dùng mã giảm giá',
    );
  }
  // Math.floor: chỉ phép toán số nguyên, tiền VND không có số lẻ (G * value đủ nhỏ để không tràn số an toàn).
  let discount =
    voucher.discountType === 'PERCENT'
      ? Math.floor((serviceAmount * voucher.value) / 100)
      : voucher.value;
  // [QUAN TRỌNG] Trần maxDiscount (chỉ có nghĩa với PERCENT, nhưng null thì bỏ qua) rồi chặn D <= G:
  // tiền dịch vụ sau giảm không bao giờ âm.
  if (voucher.maxDiscount !== null) discount = Math.min(discount, voucher.maxDiscount);
  return Math.max(0, Math.min(discount, serviceAmount));
}

/**
 * Báo giá: hàm thuần, cùng input cho cùng kết quả.
 * [QUAN TRỌNG] Công thức T = G + F - D (docs/specs/luong-nghiep-vu.md mục 3): không phụ phí theo phương thức
 * thanh toán, không phí cổng.
 */
export function computeQuote(input: QuoteInput): QuoteResponse {
  const strategy = serviceAmountStrategies[input.service.domain];
  if (!strategy) {
    throw new QuoteError(
      'QUOTE_DOMAIN_UNSUPPORTED',
      'Nhóm dịch vụ này chưa hỗ trợ báo giá tự động',
    );
  }
  const { amount: serviceAmount, lines, note } = strategy(input);
  const platformFee = input.settings.platformFee;

  // Client có gửi mã (kể cả mã không tồn tại) thì phải qua computeDiscount; không gửi thì D = 0.
  const hasVoucher = input.requestedVoucherCode !== undefined;
  const discount = hasVoucher ? computeDiscount(input.foundVoucher, serviceAmount, input.now) : 0;

  const allLines: QuoteLine[] = [
    ...lines,
    { kind: 'PLATFORM_FEE', label: 'Phí dịch vụ nền tảng', amount: platformFee },
  ];
  if (discount > 0 && input.foundVoucher) {
    // Dòng giảm giá mang dấu ÂM trong bảng kê; trường `discount` của kết quả vẫn dương.
    allLines.push({
      kind: 'DISCOUNT',
      label: `Mã giảm giá ${input.foundVoucher.code}`,
      amount: -discount,
    });
  }

  return {
    serviceId: input.service.id,
    domain: input.service.domain,
    serviceAmount,
    platformFee,
    discount,
    total: serviceAmount + platformFee - discount,
    voucherCode: hasVoucher ? (input.foundVoucher?.code ?? null) : null,
    lines: allLines,
    note,
  };
}
