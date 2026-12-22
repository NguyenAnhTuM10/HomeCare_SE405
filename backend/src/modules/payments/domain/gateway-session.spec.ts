/**
 * Unit test lớp domain HC-125: chốt không dùng lại phiên qua cổng do cổng khác mở (ADR-0003).
 */
import { assertSameGateway } from './gateway-session';

describe('assertSameGateway', () => {
  it('lets a session of the current gateway through', () => {
    expect(() => assertSameGateway({ provider: 'vnpay' }, { name: 'vnpay' })).not.toThrow();
  });

  // App phân nhánh theo code, nên cả mã lỗi lẫn HTTP 409 đều là hợp đồng.
  it('refuses a session opened by the other gateway', () => {
    expect(() => assertSameGateway({ provider: 'mock-vnpay' }, { name: 'vnpay' })).toThrow(
      expect.objectContaining({ code: 'PAYMENT_NOT_ALLOWED', status: 409 }),
    );
  });
});
