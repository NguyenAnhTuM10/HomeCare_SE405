/**
 * Quy tắc xác nhận ghim và kiểm tra phần còn thiếu của địa chỉ (HC-32).
 * Biểu mẫu Đặt lịch và Hồ sơ dùng các hàm này trước khi gửi địa chỉ.
 */
export type AddressFields = Record<'label' | 'line1' | 'ward' | 'district' | 'city', string>;
export type PinStatus = 'unconfirmed' | 'confirmed' | 'changed';

// Chỉ giữ xác nhận khi sửa tên gợi nhớ vì trường đó không mô tả vị trí thực.
export function invalidateAddressPin(status: PinStatus, field?: keyof AddressFields): PinStatus {
  return status === 'confirmed' && field !== 'label' ? 'changed' : status;
}

// Thợ chỉ được báo "đã đến" trong 100 m quanh ghim, nên phải nhìn thấy từng con hẻm mới cho xác nhận.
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
