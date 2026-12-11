import type { Address } from '../../../generated/prisma/client';
import { formatAddressLine, normalizeAddressInput, toAddressView } from './profile.mapper';

const address = {
  id: '0197c9a0-0000-7000-8000-000000000001',
  userId: '0197c9a0-0000-7000-8000-000000000002',
  label: 'Nhà',
  line1: '12 Nguyễn Văn Linh',
  ward: 'Tân Phú',
  district: 'Quận 7',
  city: 'TP.HCM',
  lat: 10.7296,
  lng: 106.7215,
  createdAt: new Date('2026-12-10T03:00:00.000Z'),
} satisfies Address;

describe('profile mapper', () => {
  it('ghép địa chỉ đủ phần, bỏ qua phường trống', () => {
    expect(formatAddressLine(address)).toBe('12 Nguyễn Văn Linh, Tân Phú, Quận 7, TP.HCM');
    expect(formatAddressLine({ ...address, ward: null })).toBe(
      '12 Nguyễn Văn Linh, Quận 7, TP.HCM',
    );
    expect(formatAddressLine({ ...address, ward: '  ' })).toBe(
      '12 Nguyễn Văn Linh, Quận 7, TP.HCM',
    );
  });

  it('đánh dấu đúng địa chỉ mặc định và giữ toạ độ', () => {
    expect(toAddressView(address, address.id)).toMatchObject({
      id: address.id,
      isDefault: true,
      lat: 10.7296,
      lng: 106.7215,
      createdAt: '2026-12-10T03:00:00.000Z',
    });
    expect(toAddressView(address, null).isDefault).toBe(false);
  });

  it('làm tròn toạ độ về 5 chữ số thập phân trước khi lưu', () => {
    const normalized = normalizeAddressInput({
      label: 'Nhà',
      line1: '12 Nguyễn Văn Linh',
      district: 'Quận 7',
      city: 'TP.HCM',
      lat: 10.729612345,
      lng: 106.721498765,
    });
    expect(normalized).toMatchObject({ lat: 10.72961, lng: 106.7215 });
  });
});
