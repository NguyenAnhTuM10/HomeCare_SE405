/**
 * Unit HC-126: kiểm nội dung HTML từ kết quả tất toán đã xác minh.
 * Jest kiểm cả trường hợp lỗi và phát lại để trình duyệt không báo sai.
 */
import { paymentReturnPage } from './payment-return.mapper';

// HC-126: chỉ giao dịch đã nhận diện mới có đường về app.
it('omits links for an unverified result', () => {
  expect(paymentReturnPage({ outcome: 'bad_signature' })).not.toMatch(
    /href=|refresh|homecare:|<script/i,
  );
});
it.each([
  ['SUCCEEDED', 'Thanh toán thành công'],
  ['CANCELLED', 'Thanh toán chưa thành công'],
  ['FAILED', 'Thanh toán chưa thành công'],
  ['PENDING', 'Đang xác nhận thanh toán'],
] as const)('shows %s in the title and body', (status, title) => {
  const page = paymentReturnPage({ outcome: 'ignored', status, target: 'top-up' });
  expect(page).toContain('<title>' + title + '</title>');
  expect(page).toContain('<h1>' + title + '</h1>');
  expect(page).toContain('homecare://technician/earnings');
  expect(page).not.toMatch(/<a [^>]*><button/);
  expect(page).toContain('role="button"');
});
