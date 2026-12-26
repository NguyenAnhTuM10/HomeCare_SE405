import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';

/**
 * Points the process at the test database. Uses DATABASE_URL_TEST when set (CI),
 * otherwise swaps the database name of DATABASE_URL: .../homecare -> .../homecare_test
 */
export function applyTestEnv(): void {
  loadDotenv({ path: resolve(__dirname, '../.env'), quiet: true });

  const devUrl =
    process.env.DATABASE_URL ?? 'postgresql://homecare:homecare@localhost:5432/homecare';
  process.env.DATABASE_URL =
    process.env.DATABASE_URL_TEST ?? devUrl.replace(/\/homecare(\?|$)/, '/homecare_test$1');

  process.env.NODE_ENV = 'test';
  process.env.THROTTLE_DISABLED = 'true';
  // The e2e suite plays the role of the load balancer: it sets X-Forwarded-For so tests can act as
  // clients from different IPs (login lockout is per account + IP).
  process.env.TRUST_PROXY = '1';
  process.env.LOG_LEVEL = 'error';
  process.env.REDIS_URL ??= 'redis://localhost:6379';
  // Keeps queue keys of a test run apart from dev data in the same Redis
  process.env.QUEUE_PREFIX ??= `homecare-test-${process.pid}`;
  process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-that-is-long-enough-123';
  // HC-36: tách cấu hình merchant của bộ e2e. Callback test ký bằng đúng khóa của tiến trình test.
  // HC-125: ép cứng vì backend/.env của máy dev có thể đang để VNPAY_PROVIDER=vnpay kèm khóa sandbox thật;
  // e2e phải luôn chạy cổng mock bằng giá trị giả. Ghi đè chứ không xóa vì ConfigModule tự đọc lại .env và chỉ
  // nhường biến đã có. payments-vnpay.e2e-spec.ts đổi sang cổng thật sau đó qua vnpay-env.ts.
  process.env.VNPAY_PROVIDER = 'mock-vnpay';
  process.env.VNPAY_TMN_CODE = 'HCDEMO01';
  process.env.VNPAY_HASH_SECRET = 'dev-e2e-vnpay-only';
  process.env.VNPAY_PAYMENT_URL = 'http://127.0.0.1:4100/paymentv2/vpcpay.html';
  process.env.VNPAY_REFUND_URL = 'http://127.0.0.1:4100/merchant_webapi/api/transaction';
  process.env.VNPAY_RETURN_URL = 'http://localhost:3020/';
  // Các bộ e2e HC-62/HC-127 kiểm đường hoàn qua cổng; refund-wallet.e2e-spec.ts tự bật hoàn vào Ví.
  process.env.REFUND_TO_WALLET = 'false';
  // HC-53: the assistant e2e never reaches a real model (a scripted one replaces it) and needs a small daily
  // allowance to hit it, with the system-wide per-minute ceiling out of the way. Forced, so a developer's .env cannot change them.
  process.env.AI_API_KEY = '';
  process.env.ASSISTANT_MAX_MESSAGES_PER_DAY = '4';
  process.env.ASSISTANT_MAX_PROVIDER_CALLS_PER_MINUTE = '1000';
}
