/**
 * Kiểm thử đơn vị quy tắc ghim địa chỉ (HC-32).
 * Jest chạy các ca biểu mẫu cần xác nhận lại ghim hoặc còn thiếu thông tin.
 */
import { invalidateAddressPin, missingAddressParts, pinBlockReason } from './address-rules';

const address = {
  label: 'Nhà riêng',
  line1: '12 Nguyễn Du',
  ward: '',
  district: 'Quận 1',
  city: 'TP.HCM',
};

describe('xác nhận ghim địa chỉ', () => {
  it.each(['line1', 'ward', 'district', 'city', undefined] as const)(
    'yêu cầu xác nhận lại khi thay đổi %s hoặc chọn điểm khác',
    (field) => {
      expect(invalidateAddressPin('confirmed', field)).toBe('changed');
    },
  );

  it('giữ xác nhận khi sửa tên gợi nhớ và giữ cảnh báo nếu vị trí đã đổi', () => {
    expect(invalidateAddressPin('confirmed', 'label')).toBe('confirmed');
    expect(invalidateAddressPin('changed', 'label')).toBe('changed');
    expect(invalidateAddressPin('unconfirmed', 'city')).toBe('unconfirmed');
  });

  it('không cho xác nhận điểm mở đầu chưa đặt ghim hoặc khi bản đồ còn quá xa', () => {
    expect(pinBlockReason(false, 17)).toContain('Kéo hoặc chạm');
    expect(pinBlockReason(true, 13)).toContain('phóng to');
    expect(pinBlockReason(true, 16)).toBeUndefined();
  });

  it('nêu đủ các mục còn thiếu và cho lưu khi đã xác nhận dù không nhập phường', () => {
    expect(missingAddressParts(address, 'confirmed')).toEqual([]);
    expect(missingAddressParts(address, 'changed')).toEqual(['xác nhận vị trí ghim']);
    expect(
      missingAddressParts(
        { label: ' ', line1: '', ward: '', district: '', city: '' },
        'unconfirmed',
      ),
    ).toEqual([
      'tên gợi nhớ',
      'số nhà, tên đường',
      'quận/huyện',
      'tỉnh/thành phố',
      'xác nhận vị trí ghim',
    ]);
  });
});
