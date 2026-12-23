/**
 * Unit test HC-36/HC-105: kiểm cách đọc callback và mã xác nhận merchant ở biên VNPay.
 */
import { signVnpParams } from '@homecare/shared';
import type { AppConfig } from '../../../common/config/app-config';
import { toIpnResponseCode } from '../mapper/ipn-response.mapper';
import { PaymentRepository } from '../repository/payment.repository';
import { PaymentSettlementService } from '../service/payment-settlement.service';
import { MockVnpayProvider } from './mock-vnpay.provider';
import { toGatewayResult, type VnpCallback } from './vnpay-callback';

const params: VnpCallback = {
  vnp_TxnRef: 'HC36',
  vnp_Amount: '15000000',
  vnp_ResponseCode: '00',
  vnp_TransactionStatus: '00',
  vnp_TransactionNo: '123',
  vnp_TmnCode: 'HCDEMO01',
};

describe('VNPay callback', () => {
  // Cả hai mã phải xác nhận thành công; 07 hoặc trạng thái 04 thắng mã dùng để kết luận hủy/thất bại.
  it.each([
    ['00', '00', 'paid'],
    ['00', '02', 'declined'],
    ['24', '02', 'cancelled'],
    ['51', '02', 'declined'],
    ['07', '00', 'review'],
    ['00', '07', 'review'],
    ['99', '04', 'review'],
    ['24', '07', 'review'],
  ] as const)('maps %s/%s to %s', (responseCode, status, outcome) => {
    expect(
      toGatewayResult({ ...params, vnp_ResponseCode: responseCode, vnp_TransactionStatus: status }),
    ).toEqual({
      txnRef: params.vnp_TxnRef,
      providerTxnNo: params.vnp_TransactionNo,
      amount: 150_000,
      outcome,
      responseCode,
    });
  });

  // Số tiền lẻ giữ nguyên để policy phát hiện lệch và không ghi sổ từ số đã làm tròn.
  it('keeps a fractional VND amount from the gateway', () => {
    expect(toGatewayResult({ ...params, vnp_Amount: '15000001' }).amount).toBe(150_000.01);
  });

  // Query lỗi hoặc chưa xác thực không được tra DB. Tiền mặt không thể khớp tra cứu của cổng dù ký đúng.
  it('rejects malformed and invalid callbacks before looking up a gateway payment', async () => {
    const secret = 'dev-test-hc36';
    const provider = new MockVnpayProvider({
      get: (key: string) => (key === 'VNPAY_TMN_CODE' ? params.vnp_TmnCode : secret),
    } as unknown as AppConfig);
    const findUnique = jest.fn().mockResolvedValue(null);
    const tx = { payment: { findUnique } };
    const prisma = { $transaction: (run: (db: typeof tx) => unknown) => run(tx) };
    const payments = new PaymentRepository(
      prisma as unknown as ConstructorParameters<typeof PaymentRepository>[0],
    );
    jest.spyOn(payments, 'recordCallback').mockResolvedValue('event-id');
    jest.spyOn(payments, 'lockTopUp').mockResolvedValue(null);
    const service = new PaymentSettlementService(
      ...([prisma, payments, {}, {}, {}, provider] as unknown as ConstructorParameters<
        typeof PaymentSettlementService
      >),
    );
    const malformed = await service.callback({ ...params, vnp_Amount: ['15000000'] }, 'ipn');
    const invalid = await service.callback({ ...params, vnp_SecureHash: 'bad' }, 'ipn');
    expect(toIpnResponseCode(malformed.outcome)).toBe('99');
    expect(toIpnResponseCode(invalid.outcome)).toBe('97');
    expect(findUnique).not.toHaveBeenCalled();
    const unknown = await service.callback(
      { ...params, vnp_SecureHash: signVnpParams(params, secret) },
      'ipn',
    );
    expect(toIpnResponseCode(unknown.outcome)).toBe('01');
    expect(findUnique).toHaveBeenCalledWith({
      where: { txnRef: params.vnp_TxnRef, provider: provider.name, method: 'GATEWAY' },
    });
  });

  // Mã xác nhận merchant độc lập với mã cổng báo, kể cả khi kết quả được giữ để xem xét.
  it.each([
    ['amount_mismatch', '04'],
    ['review', '00'],
    ['double_payment', '02'],
    ['ignored', '02'],
    ['applied', '00'],
  ] as const)('acknowledges %s with %s', (outcome, code) => {
    expect(toIpnResponseCode(outcome)).toBe(code);
  });
});
