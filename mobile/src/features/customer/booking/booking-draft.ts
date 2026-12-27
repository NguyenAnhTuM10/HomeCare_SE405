import type {
  AddressView,
  CreateBookingRequest,
  QuoteRequest,
  ServiceView,
} from '@homecare/shared';

export type BookingDomain = 'CLEANING' | 'REPAIR';

// Quy tắc đặt trước 2 giờ đến 30 ngày. App chỉ dùng để khóa lựa chọn; server vẫn là nơi kiểm thật.
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const VIETNAM_OFFSET_MS = 7 * HOUR_MS;
const MIN_LEAD_MS = 2 * HOUR_MS;
const MAX_LEAD_MS = 30 * DAY_MS;
// Bản trình bày đặt được ngay. "Bây giờ" lùi 5 phút để khách kịp chọn địa chỉ và xem giá mà giờ hẹn chưa trôi qua.
const NOW_BUFFER_MS = 5 * 60 * 1000;

const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
});
const appointmentFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short',
});
const currencyFormatter = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

export const formatBookingDay = (date: string) =>
  dateFormatter.format(new Date(`${date}T12:00:00+07:00`));
export const formatBookingTime = (instant: string) =>
  appointmentFormatter.format(new Date(instant));
export const formatBookingAmount = (amount: number) => currencyFormatter.format(amount);

// Danh sách hôm nay và 30 ngày tới theo ngày Việt Nam, không phụ thuộc múi giờ của điện thoại
// (cộng 7 giờ rồi đọc phần ngày theo UTC).
export function getBookingDays(now: number) {
  const vietnamDay = new Date(now + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
  const dayStart = Date.parse(vietnamDay);
  return Array.from({ length: 31 }, (_, offset) =>
    new Date(dayStart + offset * DAY_MS).toISOString().slice(0, 10),
  );
}

// 14 khung giờ tròn từ 07:00 đến 20:00 giờ Việt Nam; khung ngoài hạn đặt vẫn hiện nhưng bị khóa.
export function getBookingSlots(day: string, now: number, demo = false) {
  return Array.from({ length: 14 }, (_, index) => {
    const time = `${String(index + 7).padStart(2, '0')}:00`;
    const startsAt = new Date(`${day}T${time}:00+07:00`).toISOString();
    return { time, startsAt, available: isBookableTime(startsAt, now, demo) };
  });
}

/** `demo`: server đang bật công cụ trình bày nên bỏ luật đặt trước 2 giờ (docs/specs/demo-place.md). */
export function isBookableTime(startsAt: string, now: number, demo = false) {
  const leadTime = Date.parse(startsAt) - now;
  return leadTime >= (demo ? 0 : MIN_LEAD_MS) && leadTime <= MAX_LEAD_MS;
}

export const bookingNow = (now: number) => new Date(now + NOW_BUFFER_MS).toISOString();

export function formatBookingAddress(address: AddressView) {
  return [address.line1, address.ward, address.district, address.city].filter(Boolean).join(', ');
}

// Khu vực dùng để tìm KTV là quận/huyện của địa chỉ.
export function bookingArea(address: AddressView) {
  return address.district;
}

interface QuoteSelections {
  service: ServiceView;
  addOnIds: string[];
  urgencyId?: string;
  voucherCode: string;
}

// Chỉ gửi id và mã, không gửi giá: server tính tiền từ catalog. Vệ sinh mới có phụ phí, sửa chữa mới
// có mức khẩn cấp. Sắp xếp phụ phí để cùng một lựa chọn luôn ra cùng body, dù khách bấm theo thứ tự nào.
export function toQuoteRequest({
  service,
  addOnIds,
  urgencyId,
  voucherCode,
}: QuoteSelections): QuoteRequest {
  const voucher = voucherCode.trim();
  return {
    serviceId: service.id,
    addOnIds: service.domain === 'CLEANING' ? [...addOnIds].sort() : [],
    urgencyId: service.domain === 'REPAIR' ? urgencyId : undefined,
    voucherCode: voucher || undefined,
  };
}

interface BookingSelections {
  quote: QuoteRequest;
  addressId: string;
  scheduledStart: string;
  preferredTechnicianId?: string;
  deviceId?: string;
  note: string;
}

export function toBookingRequest({
  quote,
  addressId,
  scheduledStart,
  preferredTechnicianId,
  deviceId,
  note,
}: BookingSelections): CreateBookingRequest {
  return {
    ...quote,
    addressId,
    scheduledStart,
    preferredTechnicianId,
    deviceId,
    note: note.trim() || undefined,
  };
}

/** Nhóm mở sẵn khi đặt từ thiết bị: thiết bị gia dụng (APPLIANCE) nằm ở nhóm sửa chữa (đợt 1, B4a). */
export function bookingDomain(domain: string | undefined): BookingDomain {
  return domain === 'REPAIR' || domain === 'APPLIANCE' ? 'REPAIR' : 'CLEANING';
}

export interface BookingAttempt {
  body: CreateBookingRequest;
  key: string;
}

// Body y hệt lần trước thì dùng lại Idempotency-Key (server trả lại lịch cũ); body đổi thì sinh khóa mới.
export function bookingAttempt(
  previous: BookingAttempt | null,
  body: CreateBookingRequest,
  createKey: () => string,
): BookingAttempt {
  return previous && JSON.stringify(previous.body) === JSON.stringify(body)
    ? previous
    : { body, key: createKey() };
}
