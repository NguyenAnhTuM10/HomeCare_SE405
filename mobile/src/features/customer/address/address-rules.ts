/**
 * Quy tắc xác nhận ghim, kiểm tra phần còn thiếu (HC-32) và tự điền theo bản đồ (đợt 1, B3).
 * Biểu mẫu Đặt lịch và Hồ sơ dùng các hàm này trước khi gửi địa chỉ.
 */
import type { AddressSuggestion } from '@homecare/shared';

export type AddressFields = Record<'label' | 'line1' | 'ward' | 'district' | 'city', string>;
export type PinStatus = 'unconfirmed' | 'confirmed' | 'changed';

// Chỉ giữ xác nhận khi sửa tên gợi nhớ vì trường đó không mô tả vị trí thực.
export function invalidateAddressPin(status: PinStatus, field?: keyof AddressFields): PinStatus {
  return status === 'confirmed' && field !== 'label' ? 'changed' : status;
}

// Ghim là chỗ thợ tìm tới và là tâm vùng 100 m để tự báo "đã đến", nên phải nhìn thấy từng con hẻm mới cho xác nhận.
export const minConfirmZoom = 16;

/** Vì sao chưa xác nhận được ghim; undefined là được phép. Chặn việc xác nhận nhầm tâm bản đồ mặc định. */
export function pinBlockReason(placed: boolean, zoom: number) {
  if (!placed) return 'Kéo hoặc chạm bản đồ để đặt ghim đúng nhà trước khi xác nhận.';
  if (zoom < minConfirmZoom) return 'Bấm + để phóng to, rồi đặt ghim đúng cổng nhà.';
  return undefined;
}

export function missingAddressParts(address: AddressFields, status: PinStatus) {
  return [
    !address.label.trim() && 'tên gợi nhớ',
    address.line1.trim().length < 5 && 'số nhà, tên đường',
    !address.district.trim() && 'quận/huyện',
    !address.city.trim() && 'tỉnh/thành phố',
    status !== 'confirmed' && 'xác nhận vị trí ghim',
  ].filter((part): part is string => !!part);
}

/** Ô do app điền và giá trị đã điền; khác giá trị này nghĩa là khách đã sửa tay. */
export type AutoFilled = Partial<AddressFields>;

const suggestionFields = ['line1', 'ward', 'district', 'city'] as const;

/**
 * Chỉ điền ô đang trống hoặc ô app tự điền mà khách chưa sửa, để điểm mới thay được dữ liệu điểm cũ.
 * Tra không được (toàn null) thì xóa phần app điền cho điểm cũ: địa chỉ không được lệch với ghim.
 * Không đụng tới trạng thái xác nhận ghim: dữ liệu này mô tả đúng điểm khách vừa đặt.
 */
export function applyAddressSuggestion(
  address: AddressFields,
  auto: AutoFilled,
  suggestion: AddressSuggestion,
  defaultLabel: boolean,
) {
  const next = { ...address };
  const filled: AutoFilled = { ...auto };
  for (const field of suggestionFields) {
    if (next[field].trim() && next[field] !== auto[field]) continue;
    next[field] = suggestion[field] ?? '';
    filled[field] = next[field];
  }
  if (defaultLabel && !next.label.trim()) next.label = 'Nhà';
  const fromMap = suggestionFields.some(
    (field) => !!suggestion[field] && next[field] === suggestion[field],
  );
  return { address: next, auto: filled, fromMap };
}

/** Tên quận phải khớp `backend/src/common/bootstrap/hcmc-districts.ts` vì điều phối so theo tên. */
export const hcmcDistrictNames = [
  'Quận 1',
  'Quận 3',
  'Quận 4',
  'Quận 5',
  'Quận 6',
  'Quận 7',
  'Quận 8',
  'Quận 10',
  'Quận 11',
  'Quận 12',
  'Bình Thạnh',
  'Phú Nhuận',
  'Tân Bình',
  'Tân Phú',
  'Gò Vấp',
  'Bình Tân',
  'TP Thủ Đức',
  'Nhà Bè',
  'Hóc Môn',
  'Bình Chánh',
  'Củ Chi',
  'Cần Giờ',
];

/** Chip gợi ý quận chỉ cho TP.HCM; quận đang chọn đứng đầu để khách thấy ngay. */
export function districtChips(city: string, district: string) {
  if (!/hcm|hồ chí minh/i.test(city)) return [];
  return hcmcDistrictNames.includes(district)
    ? [district, ...hcmcDistrictNames.filter((name) => name !== district)]
    : hcmcDistrictNames;
}
