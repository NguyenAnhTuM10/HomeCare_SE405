// Test unit lớp mapper: kiểm ghi chú công khai để tránh lộ dữ liệu cá nhân (§6.5).
import { publicNote } from './resale-market.mapper';

describe('publicNote', () => {
  it.each([
    '0901/234/567',
    '０９１２３４５６７８',
    '0912\u200b345678',
    'không chín một hai ba bốn năm sáu bảy tám',
  ])('che %s và giữ nguyên mô tả kỹ thuật', (phone) => {
    const note = 'Móp 12,5 cm từ 2022, không lạnh sau hai giờ. 220 V, 50 Hz. Gọi ' + phone;
    expect(publicNote({ code: 'operation.cooling', answer: 'DEFECT', note }, null)).toBe(
      'Móp 12,5 cm từ 2022, không lạnh sau hai giờ. 220 V, 50 Hz. Gọi •••••',
    );
  });

  it.each([
    ['ＡＢ０９１２３４５６７８', 'AB0912'],
    ['０９１２３４５６７８', '１２３４５'],
    ['０９１２３４５６７８ＡＢ', '５６７８ＡＢ'],
  ])('chỉ che một lần khi serial chồng số toàn khổ %s', (value, serial) => {
    const note = '🔧 Tem ' + value + ', gọi 0901/234/567 5 cm.';
    expect(publicNote({ code: 'condition.body', answer: 'DEFECT', note }, serial)).toBe(
      '🔧 Tem •••••, gọi ••••• 5 cm.',
    );
  });

  it.each([
    '0912345678',
    '0912 345 678',
    '+84.912.345.678',
    '0283-822-1234',
    '(028) 3822 1234',
    '0912–345–678',
    '84912345678',
    '0084 912 345 678',
    '+84 (0)912 345 678',
    '+840912345678',
    '840912345678',
    '00840912345678',
    '+8402838221234',
  ])('che số %s khi phiếu không có serial và giữ số đo, năm', (phone) => {
    const note = `Móp 12,5 cm từ 2022. Liên hệ ${phone}.`;
    expect(publicNote({ code: 'condition.door', answer: 'DEFECT', note }, null)).toBe(
      'Móp 12,5 cm từ 2022. Liên hệ •••••.',
    );
  });

  it('giữ số đo đứng ngay sau số di động', () => {
    const note = 'Liên hệ 0912345678 5 cm là chiều rộng vết móp.';
    expect(publicNote({ code: 'condition.door', answer: 'DEFECT', note }, null)).toBe(
      'Liên hệ ••••• 5 cm là chiều rộng vết móp.',
    );
  });

  it('che trọn serial có dãy số giống số điện thoại', () => {
    const note = 'Tem ghi WMK0123456789XZ, vỏ móp.';
    expect(publicNote({ code: 'condition.body', answer: 'DEFECT', note }, 'WMK0123456789XZ')).toBe(
      'Tem ghi •••••, vỏ móp.',
    );
  });

  it.each([
    ['Gọi 0912345678 nhé', '12345', 'Gọi ••••• nhé'],
    ['Gọi 0912345678AB nhé', '5678AB', 'Gọi ••••• nhé'],
    ['Tem 12345, gọi 0912345678', '12345', 'Tem •••••, gọi •••••'],
  ])('che trọn khi serial và số điện thoại chồng lên nhau: %s', (note, serial, expected) => {
    expect(publicNote({ code: 'condition.body', answer: 'DEFECT', note }, serial)).toBe(expected);
  });

  it('che serial viết rời và mọi số điện thoại trong cùng ghi chú', () => {
    const note = 'Tem 3 0 1 k w. Liên hệ 0912 345 678 hoặc +84-912-345-678.';
    expect(publicNote({ code: 'condition.body', answer: 'DEFECT', note }, '301-KW')).toBe(
      'Tem •••••. Liên hệ ••••• hoặc •••••.',
    );
  });

  it.each(['identity.serial', 'papers.warranty'])('ẩn toàn bộ ghi chú mục %s', (code) => {
    expect(publicNote({ code, answer: 'OK', note: 'Đã kiểm tra' }, null)).toBeNull();
  });
});
