// Test cấu hình: tua nhanh chỉ dùng được trên cổng giả lập.
import { validateEnv } from '../../../common/config/env.schema';

const base = { DATABASE_URL: 'test', REDIS_URL: 'test', JWT_ACCESS_SECRET: 'x'.repeat(32) };
describe('DEMO_TOOLS', () => {
  it('mặc định tắt, chỉ bật khi ghi rõ true', () => {
    expect(validateEnv(base).DEMO_TOOLS).toBe(false);
    expect(validateEnv({ ...base, DEMO_TOOLS: 'true' }).DEMO_TOOLS).toBe(true);
  });
  it.each([{ NODE_ENV: 'production' }, { VNPAY_PROVIDER: 'vnpay' }])('cấm cấu hình %j', (extra) => {
    expect(() => validateEnv({ ...base, ...extra, DEMO_TOOLS: 'true' })).toThrow('DEMO_TOOLS');
  });
});
