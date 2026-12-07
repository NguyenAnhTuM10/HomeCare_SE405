/**
 * Unit test HC-36 gọi policy IPN thuần để kiểm tra thứ tự từ chối theo ADR-0003.
 */
import { decideIpn, type IpnParams } from './payment-ipn';

const now = new Date('2026-12-07T12:00:00Z');
const pending = {
  status: 'PENDING',
  amount: 150_000,
  expiresAt: new Date(now.getTime() + 1),
} as const;
const params: IpnParams = {
  vnp_TxnRef: 'HC36',
  vnp_Amount: '15000000',
  vnp_ResponseCode: '00',
  vnp_TransactionStatus: '00',
  vnp_TransactionNo: '123',
  vnp_TmnCode: 'HCDEMO01',
};

describe('decideIpn', () => {
  // Không dùng mã giao dịch của callback lỗi định dạng hoặc chưa xác thực.
  it('rejects malformed requests and invalid signatures before looking up the payment', () => {
    expect(decideIpn(null, null, false, now)).toEqual({ code: '99' });
    expect(decideIpn(null, params, false, now)).toEqual({ code: '97' });
    expect(decideIpn(null, params, true, now)).toEqual({ code: '01' });
  });

  // [QUAN TRỌNG] Kiểm số tiền trước trạng thái cuối, kể cả khi cổng gửi lại.
  it('checks the amount before rejecting a confirmed payment', () => {
    const succeeded = { ...pending, status: 'SUCCEEDED' } as const;
    expect(decideIpn(succeeded, { ...params, vnp_Amount: '100' }, true, now)).toEqual({
      code: '04',
    });
    expect(decideIpn(succeeded, params, true, now)).toEqual({ code: '02' });
  });

  // Hạn tuyệt đối vẫn có hiệu lực khi job nền chưa cập nhật EXPIRED.
  it('ignores an attempt at the expiry boundary while it is still stored as PENDING', () => {
    expect(decideIpn({ ...pending, expiresAt: now }, params, true, now)).toEqual({ code: '02' });
  });

  // Cả mã phản hồi và trạng thái cổng phải xác nhận thành công theo ADR-0003.
  it.each([
    ['00', '00', 'SUCCEEDED'],
    ['00', '02', 'FAILED'],
    ['24', '02', 'CANCELLED'],
    ['51', '02', 'FAILED'],
  ])('acknowledges gateway result %s/%s as %s', (responseCode, transactionStatus, status) => {
    expect(
      decideIpn(
        pending,
        { ...params, vnp_ResponseCode: responseCode, vnp_TransactionStatus: transactionStatus },
        true,
        now,
      ),
    ).toEqual({ code: '00', status });
  });
});
