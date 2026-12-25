/**
 * Layer mapper HC-126: PaymentReturnService dựng trang quay về từ kết quả đã xác minh.
 * Chỉ dùng thông báo cố định và UUID trong DB theo ADR-0003, không nhận query trình duyệt.
 */
import { createHash } from 'node:crypto';
import {
  mobilePaymentReturnUrl,
  mobileDebtPaymentReturnUrl,
  mobileOrderReturnUrl,
  MOBILE_TOP_UP_RETURN_URL,
} from '@homecare/shared';
import type { SettlementResult } from '../service/payment-settlement.service';

// HC-126: chỉ cho phép đúng CSS tĩnh của trang, không tải font, script hay ảnh bên ngoài.
const styles = `body{margin:0;background:#f2f8f7;color:#12332f;font:1rem/1.6 system-ui,sans-serif}
main{max-width:27rem;margin:12vh auto;padding:1.5rem}
h1{font-size:1.75rem;line-height:1.25}
p{color:#385653}
a{display:inline-block;margin-top:1rem;padding:.75rem 1.25rem;border-radius:.75rem;background:#096957;color:white;text-decoration:none;font-weight:600}`;
const styleHash = createHash('sha256').update(styles).digest('base64');
export const PAYMENT_RETURN_CSP = `default-src 'none'; style-src 'sha256-${styleHash}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`;

export function paymentReturnPage({ target, status }: SettlementResult): string {
  // PAY-7: chỉ trạng thái đã ghi nhận mới được báo thành công, sai lệch chờ admin kiểm tra.
  const title =
    status === 'SUCCEEDED'
      ? 'Thanh toán thành công'
      : status === 'CANCELLED' || status === 'FAILED'
        ? 'Thanh toán chưa thành công'
        : 'Đang xác nhận thanh toán';
  const message =
    status === 'SUCCEEDED'
      ? 'HomeCare đã ghi nhận giao dịch của bạn.'
      : status === 'CANCELLED' || status === 'FAILED'
        ? 'Bạn có thể mở ứng dụng HomeCare để thử lại.'
        : 'Vui lòng kiểm tra trạng thái trong ứng dụng HomeCare trước khi thanh toán lại.';
  const link = !target
    ? null
    : target === 'top-up'
      ? MOBILE_TOP_UP_RETURN_URL
      : 'orderId' in target
        ? mobileOrderReturnUrl(target.orderId)
        : target.debtId
          ? mobileDebtPaymentReturnUrl(target.debtId)
          : mobilePaymentReturnUrl(target.bookingId);
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${styles}</style>
${link ? '<meta http-equiv="refresh" content="2;url=' + link + '">' : ''}
</head>
<body>
<main>
<h1>${title}</h1>
<p>${message}</p>
${link ? '<a href="' + link + '" role="button">Quay lại HomeCare</a>' : ''}
</main>
</body>
</html>`;
}
