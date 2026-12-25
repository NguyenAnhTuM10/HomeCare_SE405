/**
 * Cấu hình e2e HC-125: chạy ứng dụng với cổng VNPay chính thức bằng mã merchant và khóa giả.
 * payments-vnpay.e2e-spec.ts phải import file này TRƯỚC AppModule vì ConfigModule đọc env ngay lúc nạp.
 * Jest tạo bản sao process.env cho từng file test nên các bộ e2e dùng cổng mock không bị ảnh hưởng.
 */

// Khóa của cổng mock đang có hiệu lực trong bộ e2e, giữ lại để thử ký IPN bằng khóa này.
export const MOCK_HASH_SECRET = process.env.VNPAY_HASH_SECRET!;

process.env.VNPAY_PROVIDER = 'vnpay';
process.env.VNPAY_TMN_CODE = 'TESTVNP1';
process.env.VNPAY_HASH_SECRET = 'e2e-fake-official-vnpay-secret';
// Chỉ để dựng URL: e2e không gọi ra VNPay.
process.env.VNPAY_PAYMENT_URL = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
process.env.VNPAY_RETURN_URL = 'https://example.test/api/v1/payments/vnpay/return';
// HC-127: test-env trỏ biến này về cổng mock qua HTTP, chế độ vnpay chỉ nhận HTTPS. Test thay fetch, không gọi thật.
process.env.VNPAY_REFUND_URL = 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
