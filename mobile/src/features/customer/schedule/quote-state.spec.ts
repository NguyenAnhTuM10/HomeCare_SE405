// Test nội dung thẻ báo giá khách theo HC-102 và spec resale §6.2.
// Số tiền sau kiểm lại phải bỏ đúng tiền sửa khi máy vẫn chưa đạt.
import type { RepairEstimate } from '@homecare/shared';
import { quoteView, type QuoteView } from './quote-state';

const quote: RepairEstimate = {
  id: 'quote',
  lines: [{ code: 'washer.pump', title: 'Thay bơm', price: 123456 }],
  note: 'Bơm không chạy',
  photos: ['photo'],
  amount: 123456,
  total: 287900,
  approved: null,
};

const inspectionNotes = [
  'Sửa mà vẫn không đạt thì bạn không phải trả tiền sửa.',
  'Tiền sửa trong lượt kiểm định không kèm bảo hành làm lại 7 ngày.',
];

type QuoteCase = [
  string,
  RepairEstimate['approved'],
  boolean,
  number | null,
  QuoteView['status'],
  boolean,
  QuoteView['totalLabel'],
  number,
  string[],
];

const ordinaryCases: QuoteCase[] = [
  ['chờ duyệt', null, true, null, 'Chờ bạn duyệt', true, 'Tổng nếu duyệt', 287900, []],
  ['lịch hết hiệu lực', null, false, null, 'Đã hết hiệu lực', false, 'Tổng nếu duyệt', 287900, []],
  ['đã duyệt', true, false, null, 'Đã duyệt', false, 'Tổng sau khi duyệt', 287900, []],
  ['đã từ chối', false, true, null, 'Đã từ chối', false, 'Tổng giữ nguyên', 164444, []],
];

it.each(ordinaryCases)(
  'giữ nguyên chữ và số HC-102 khi báo giá thường %s',
  (_name, approved, active, left, status, canDecide, totalLabel, total, notes) => {
    expect(quoteView({ ...quote, approved }, active, left)).toEqual({
      status,
      canDecide,
      totalLabel,
      total,
      notes,
    });
  },
);

const inspectionCases: QuoteCase[] = [
  [
    'còn 1 giây',
    null,
    true,
    1,
    'Chờ bạn duyệt',
    true,
    'Tổng nếu duyệt, chưa gồm phí đăng tin',
    287900,
    inspectionNotes,
  ],
  [
    'hết giờ',
    null,
    true,
    0,
    'Đã hết hiệu lực',
    false,
    'Tổng nếu duyệt, chưa gồm phí đăng tin',
    287900,
    [],
  ],
  [
    'lịch hết hiệu lực',
    null,
    false,
    59,
    'Đã hết hiệu lực',
    false,
    'Tổng nếu duyệt, chưa gồm phí đăng tin',
    287900,
    [],
  ],
  [
    'đã duyệt',
    true,
    true,
    0,
    'Đã duyệt',
    false,
    'Tổng sau khi duyệt, chưa gồm phí đăng tin',
    287900,
    [],
  ],
  ['đã từ chối', false, true, 0, 'Đã từ chối', false, 'Tổng giữ nguyên', 164444, []],
];

it.each(inspectionCases)(
  'hiển thị báo giá kiểm định khi %s',
  (_name, approved, active, left, status, canDecide, totalLabel, total, notes) => {
    const inspectionQuote: RepairEstimate = { ...quote, approved, voided: false };
    if (approved === null) inspectionQuote.expiresInSec = 900;

    expect(quoteView(inspectionQuote, active, left)).toEqual({
      status,
      canDecide,
      totalLabel,
      total,
      notes,
    });
  },
);

it('bỏ tiền sửa khi báo giá đã duyệt nhưng kiểm lại vẫn không đạt', () => {
  expect(quoteView({ ...quote, approved: true, voided: true }, false, null)).toEqual({
    status: 'Sửa chưa đạt, không tính tiền',
    canDecide: false,
    totalLabel: 'Tổng giữ nguyên',
    total: 164444,
    notes: [],
  });
});
