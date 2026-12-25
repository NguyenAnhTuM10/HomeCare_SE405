/**
 * Kiểm thử đơn vị quy tắc ghim địa chỉ (HC-32).
 * Jest chạy các ca biểu mẫu cần xác nhận lại ghim hoặc còn thiếu thông tin.
 */
import { hcmcDistricts } from '../../../../../backend/src/common/bootstrap/hcmc-districts';
import {
  applyAddressSuggestion,
  districtChips,
  hcmcDistrictNames,
  invalidateAddressPin,
  missingAddressParts,
  pinBlockReason,
} from './address-rules';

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

describe('tự điền địa chỉ theo bản đồ', () => {
  const empty = { label: '', line1: '', ward: '', district: '', city: '' };
  const first = { line1: '3 Đường A', ward: 'Phường A', district: 'Quận 7', city: 'TP.HCM' };
  const second = { line1: null, ward: 'Phường B', district: 'Quận 1', city: 'TP.HCM' };

  it('chỉ điền ô trống, không đè chữ khách đã gõ', () => {
    const typed = { ...empty, line1: '9 Hẻm của tôi', label: 'Công ty' };
    const result = applyAddressSuggestion(typed, {}, first, true);

    expect(result.address).toEqual({
      label: 'Công ty',
      line1: '9 Hẻm của tôi',
      ward: 'Phường A',
      district: 'Quận 7',
      city: 'TP.HCM',
    });
    expect(result.fromMap).toBe(true);
  });

  it('điểm mới cập nhật ô app tự điền, giữ ô khách đã sửa', () => {
    const one = applyAddressSuggestion(empty, {}, first, true);
    expect(one.address.label).toBe('Nhà');
    const edited = { ...one.address, ward: 'Phường khách sửa' };
    const two = applyAddressSuggestion(edited, one.auto, second, false);

    expect(two.address).toMatchObject({
      line1: '',
      ward: 'Phường khách sửa',
      district: 'Quận 1',
    });
  });

  it('tra không được ở điểm mới thì bỏ chữ của điểm cũ, giữ chữ khách gõ; không đặt tên khi đã có địa chỉ', () => {
    const nothing = { line1: null, ward: null, district: null, city: null };
    const one = applyAddressSuggestion(empty, {}, first, false);
    expect(one.address.label).toBe('');
    const edited = { ...one.address, line1: '9 Hẻm của tôi' };
    const two = applyAddressSuggestion(edited, one.auto, nothing, false);

    expect(two.address).toEqual({ ...empty, line1: '9 Hẻm của tôi' });
    expect(two.fromMap).toBe(false);
  });

  it('chip quận khớp danh sách server, chỉ hiện ở TP.HCM', () => {
    expect(hcmcDistrictNames).toEqual(hcmcDistricts.map((district) => district.name));
    expect(districtChips('TP.HCM', 'Quận 7')[0]).toBe('Quận 7');
    expect(districtChips('Đà Nẵng', '')).toEqual([]);
  });
});
