/**
 * Kiểm thử nghiệp vụ HC-99 trước POST /disputes.
 * Đối chiếu giới hạn form và lỗi API bằng tiếng Việt.
 */
import { disputeError, validForm, nextAttempt } from './state';

// Hai biên được phép, khoảng trắng thừa không giúp vượt độ dài tối thiểu.
it.each([
  [9, 1, false],
  [10, 1, true],
  [1000, 6, true],
  [1001, 1, false],
  [10, 0, false],
  [10, 7, false],
])('mô tả %i ký tự và %i ảnh', (length, count, valid) => {
  expect(validForm('OTHER', ' ' + 'a'.repeat(length) + ' ', count, false)).toBe(valid);
});

// Không cho khách tự mở chênh lệch tiền mặt hoặc dùng hạn bảo hành cho loại khác.
it('giới hạn loại theo cửa sổ của lịch', () => {
  const text = 'Dịch vụ chưa đạt';
  expect(validForm('CASH_MISMATCH', text, 1, false)).toBe(false);
  expect(validForm('DAMAGE', text, 1, false)).toBe(true);
  expect(validForm('SERVICE_QUALITY', text, 1, true)).toBe(false);
  expect(validForm('WARRANTY_REDO', text, 1, true)).toBe(true);
});

// Phân biệt các lỗi 400 và 409 thay vì hiển thị mã kỹ thuật.
it.each([
  ['DISPUTE_WINDOW_CLOSED', 'hết hạn'],
  ['DISPUTE_NOT_ALLOWED', 'chưa đủ điều kiện'],
  ['DISPUTE_ALREADY_OPEN', 'đang xử lý'],
  ['DISPUTE_PHOTO_MISSING', 'Thiếu ảnh'],
  ['VALIDATION_FAILED', 'không hợp lệ'],
  ['INTERNAL', 'kết nối'],
])('diễn giải %s', (code, part) => {
  expect(disputeError(code)).toContain(part);
});

// Cùng yêu cầu giữ khóa, thay mô tả hoặc ảnh là yêu cầu khác.
it('phân biệt thử lại với sửa nội dung', () => {
  const input = { bookingId: 'b', kind: 'OTHER', description: 'Hỏng thiết bị' } as const;
  const uuid = jest.fn(() => 'key');
  const attempt = nextAttempt(null, input, ['a'], uuid);
  expect(nextAttempt(attempt, input, ['a'], uuid)).toBe(attempt);
  expect(nextAttempt(attempt, input, ['b'], uuid)).not.toBe(attempt);
  expect(nextAttempt(attempt, { ...input, description: 'Máy vẫn hỏng' }, ['a'], uuid)).not.toBe(
    attempt,
  );
  expect(uuid).toHaveBeenCalledTimes(3);
});

// Spec đồ cũ mục 6.1: lịch kiểm định vẫn nhận khiếu nại chất lượng trong 24 giờ.
it('lọc bảo hành và làm lại riêng cho lịch kiểm định', () => {
  expect(validForm('WARRANTY_REDO', 'Kết quả chưa đúng', 1, false, 'INSPECTION')).toBe(false);
  expect(validForm('SERVICE_QUALITY', 'Kết quả chưa đúng', 1, false, 'INSPECTION')).toBe(true);
  expect(validForm('WARRANTY_REDO', 'Kết quả chưa đúng', 1, true, 'INSPECTION')).toBe(false);
  expect(validForm('WARRANTY_REDO', 'Kết quả chưa đúng', 1, true, 'REPAIR')).toBe(true);
});
