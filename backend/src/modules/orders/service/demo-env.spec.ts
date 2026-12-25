// Test cấu hình: tua nhanh chỉ dùng được khi không có tiền thật (cổng giả lập hoặc sandbox của VNPay).
import { validateEnv } from '../../../common/config/env.schema';

const base = { DATABASE_URL: 'test', REDIS_URL: 'test', JWT_ACCESS_SECRET: 'x'.repeat(32) };
describe('DEMO_TOOLS', () => {
  it('mặc định tắt, chỉ bật khi ghi rõ true', () => {
    expect(validateEnv(base).DEMO_TOOLS).toBe(false);
    expect(validateEnv({ ...base, DEMO_TOOLS: 'true' }).DEMO_TOOLS).toBe(true);
  });
  const vnpay = {
    VNPAY_PROVIDER: 'vnpay',
    VNPAY_TMN_CODE: 'TESTVNP1',
    VNPAY_HASH_SECRET: 'unit-test-vnpay-secret',
    VNPAY_RETURN_URL: 'http://localhost:4010/api/v1/payments/vnpay/return',
  };
  const sandbox = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
  it.each([
    { NODE_ENV: 'production' },
    { ...vnpay, VNPAY_PAYMENT_URL: 'https://pay.vnpay.vn/vpcpay.html' },
    { ...vnpay, VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn.example.test/pay' },
    { ...vnpay, VNPAY_PAYMENT_URL: sandbox, NODE_ENV: 'production' },
  ])('cấm cấu hình %j', (extra) => {
    expect(() => validateEnv({ ...base, ...extra, DEMO_TOOLS: 'true' })).toThrow('DEMO_TOOLS');
  });
  it('sandbox của VNPay chỉ có thẻ thử nên dùng được trên máy, quay về localhost không cần HTTPS', () => {
    const env = { ...base, ...vnpay, VNPAY_PAYMENT_URL: sandbox, DEMO_TOOLS: 'true' };
    expect(validateEnv(env)).toMatchObject({ DEMO_TOOLS: true, VNPAY_PROVIDER: 'vnpay' });
    const lan = 'http://192.168.1.5:4010/api/v1/payments/vnpay/return';
    expect(() => validateEnv({ ...env, VNPAY_RETURN_URL: lan })).toThrow('VNPAY_RETURN_URL');
  });
});
