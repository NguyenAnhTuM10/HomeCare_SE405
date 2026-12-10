import { buildPaymentMethods } from './payment-method.catalog';

describe('payment method catalog', () => {
  it('dựng đủ bốn phương thức thanh toán theo mock', () => {
    const methods = buildPaymentMethods('Nguyễn Minh Khang');
    expect(methods.map((method) => method.id)).toEqual(['card', 'wallet', 'bank', 'cash']);
    expect(
      methods.every((method) => method.detail === `${method.provider} - ${method.accountValue}`),
    ).toBe(true);
  });

  it('chỉ dùng tên của chính người gọi, không lộ thông tin tài khoản mẫu', () => {
    const [first] = buildPaymentMethods('Trần Hà Linh');
    const [other] = buildPaymentMethods('Nguyễn Minh Khang');
    expect(first.accountLabel).toBe('Trần Hà Linh');
    expect(other.accountLabel).toBe('Nguyễn Minh Khang');
    expect(first.detail).not.toContain('Nguyễn Minh Khang');
    expect(first.accountValue).not.toMatch(/\d{4}/);
  });

  it('giữ phí ví điện tử do server quy định', () => {
    const wallet = buildPaymentMethods('A').find((method) => method.id === 'wallet');
    expect(wallet?.fee).toBe(2_500);
  });
});
