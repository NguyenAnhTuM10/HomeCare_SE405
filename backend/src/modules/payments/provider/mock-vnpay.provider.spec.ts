/**
 * Kiểm cách provider phân loại phản hồi hoàn tiền (HC-62).
 * Chỉ "cổng từ chối rõ ràng" mới được phép đóng khoản hoàn, mọi kết quả chưa rõ phải giữ để thử lại.
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../../common/config/app-config';
import { MockVnpayProvider } from './mock-vnpay.provider';
import { GatewayRefundRejectedError } from './payment-provider';

const values: Record<string, string> = {
  VNPAY_HASH_SECRET: 'unit-test-secret',
  VNPAY_TMN_CODE: 'HCDEMO01',
  VNPAY_PAYMENT_URL: 'http://localhost:4100/pay',
};
const config = { get: (key: string) => values[key] } as unknown as AppConfig;

describe('MockVnpayProvider.refund', () => {
  const provider = new MockVnpayProvider(config);
  const request = {
    refundId: randomUUID(),
    txnRef: 'TXN1',
    providerTxnNo: '1',
    amount: 10_000,
    paidAmount: 20_000,
  };
  const respond = (status: number, body: unknown) =>
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.mocked(global.fetch).mockRestore?.();
  });

  it('reports a definitive rejection when the gateway answers 409 with code 04', async () => {
    respond(409, { vnp_ResponseCode: '04' });
    await expect(provider.refund(request)).rejects.toBeInstanceOf(GatewayRefundRejectedError);
  });

  it.each([
    ['malformed request', 400, { vnp_ResponseCode: '99' }],
    ['wrong signature', 403, { vnp_ResponseCode: '97' }],
    ['code 04 without 409', 500, { vnp_ResponseCode: '04' }],
    ['409 without code 04', 409, { error: 'conflict' }],
    ['unsigned success', 200, { vnp_ResponseCode: '00' }],
  ])('keeps the outcome unknown for %s', async (_name, status, body) => {
    respond(status, body);
    await expect(provider.refund(request)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });

  it('keeps the outcome unknown when the request times out', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout'));
    await expect(provider.refund(request)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });
});
