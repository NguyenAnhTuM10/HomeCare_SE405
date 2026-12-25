# Cổng thanh toán thử HomeCare

HC-19 và HC-80 cung cấp cổng giả lập thẻ ATM, OTP và VietQR tại `http://127.0.0.1:4100`, kèm API truy vấn và hoàn tiền `/merchant_webapi/api/transaction` (HC-127). Cổng chạy trên máy phát triển bên cạnh các dịch vụ Compose. [Đặc tả giao thức và kịch bản](../docs/specs/payment-sandbox.md).

## Chạy

Từ thư mục gốc, tạo `payment-sandbox/.env` với `SANDBOX_HASH_SECRET` là khóa thử tự tạo. Có thể tạo giá trị bằng `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"`. Đặt `SANDBOX_TMN_CODE` nếu dùng mã khác `HCDEMO01`. Khi tích hợp với HomeCare, dùng cùng khóa cho `VNPAY_HASH_SECRET` và trỏ `SANDBOX_IPN_URL` tới IPN của backend.

```sh
pnpm --filter @homecare/shared build
pnpm sandbox:dev
```

## Demo với merchant cục bộ

Để demo trước HC-36, đặt thêm `SANDBOX_IPN_URL=http://127.0.0.1:4101/ipn` trong `payment-sandbox/.env` trước khi chạy cổng. Tại một terminal khác ở thư mục gốc, chạy `node --env-file=payment-sandbox/.env` và dán đoạn sau vào REPL.

```js
const http = require('node:http');
const { signVnpParams, verifyVnpSignature } = require('./packages/shared/dist');
const devSecret = process.env.SANDBOX_HASH_SECRET;
const seen = new Set();
http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:4101');
    if (url.pathname === '/return') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Trình duyệt đã quay về từ sandbox.');
    }
    const params = Object.fromEntries(url.searchParams);
    const valid = verifyVnpSignature(params, devSecret);
    const RspCode = valid ? (seen.has(params.vnp_TxnRef) ? '02' : '00') : '97';
    if (valid) seen.add(params.vnp_TxnRef);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ RspCode }));
  })
  .listen(4101, '127.0.0.1');
const makeCheckout = (txnRef = 'DEMO-' + Date.now()) => {
  const params = {
    vnp_TmnCode: process.env.SANDBOX_TMN_CODE || 'HCDEMO01',
    vnp_Amount: '12500000',
    vnp_TxnRef: txnRef,
    vnp_ReturnUrl: 'http://127.0.0.1:4101/return',
    vnp_OrderInfo: 'Dọn nhà thử nghiệm',
    vnp_CreateDate: new Date().toISOString().slice(0, 19).replace(/\D/g, ''),
  };
  const query = new URLSearchParams({
    ...params,
    vnp_SecureHash: signVnpParams(params, devSecret),
  });
  return (
    'http://127.0.0.1:' + (process.env.SANDBOX_PORT || '4100') + '/paymentv2/vpcpay.html?' + query
  );
};
makeCheckout();
```

Mở URL REPL trả về. Thẻ và OTP thử có sẵn trên trang. Chọn một kịch bản trước khi gửi kết quả ATM hoặc bấm nút mô phỏng ngân hàng ở tab VietQR. Kiểm tra `RspCode` trên terminal sandbox. Gọi lại `makeCheckout()` cho mỗi giao dịch mới.

## Demo đối soát khi mất IPN

Chọn kịch bản **Không gửi IPN (thử đối soát)** trước khi gửi kết quả. Cổng lưu giao dịch vào `.sandbox-refunds/`, không gọi IPN và vẫn đưa trình duyệt quay về. HomeCare cập nhật được thanh toán nhờ URL quay về hoặc worker hỏi lại bằng `querydr` (HC-128). Xóa thư mục đó nếu muốn làm lại từ đầu.

```sh
pnpm --filter @homecare/payment-sandbox test
```
