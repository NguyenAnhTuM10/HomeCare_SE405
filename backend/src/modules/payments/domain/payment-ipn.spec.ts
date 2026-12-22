/**
 * Unit test HC-36/HC-105 kiểm thứ tự từ chối IPN và ranh giới giữa cổng với tiền mặt.
 */
import { decideIpn, type IpnParams } from './payment-ipn';

const now = new Date('2026-12-07T12:00:00Z');
const pending = {
  method: 'GATEWAY',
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

  // HC-105: chữ ký hợp lệ và đúng số tiền vẫn không cho cổng quyết định một khoản tiền mặt.
  it('treats a cash payment as unknown to the gateway', () => {
    expect(decideIpn({ ...pending, method: 'CASH' }, params, true, now)).toEqual({ code: '01' });
  });

  // [QUAN TRỌNG] Kiểm số tiền trước trạng thái cuối, kể cả khi cổng gửi lại.
  it('checks the amount before rejecting a confirmed payment', () => {
    const succeeded = { ...pending, status: 'SUCCEEDED' } as const;
    expect(decideIpn(succeeded, { ...params, vnp_Amount: '100' }, true, now)).toEqual({
      code: '04',
    });
    expect(decideIpn(succeeded, params, true, now)).toEqual({ code: '02' });
  });

  // PAY-7: hết hạn chỉ đóng checkout, kể cả khi job đã chuyển EXPIRED.
  it.each(['PENDING', 'EXPIRED'] as const)('accepts a late debit for %s', (status) => {
    const late = { ...pending, status, expiresAt: now };
    expect(decideIpn(late, params, true, now)).toEqual({ code: '00', status: 'SUCCEEDED' });
    expect(decideIpn(late, { ...params, vnp_ResponseCode: '24' }, true, now)).toEqual({
      code: '02',
    });
  });

  // ADR-0003: ngân hàng báo nghi ngờ ở một trong hai trường thì phải chờ đối soát.
  it.each(['vnp_ResponseCode', 'vnp_TransactionStatus'])('holds a debit flagged by %s', (field) => {
    expect(decideIpn(pending, { ...params, [field]: '07' }, true, now)).toEqual({
      code: '00',
      review: true,
    });
  });

  // VNPay: trạng thái 04 là ngân hàng đã trừ tiền nhưng giao dịch chưa hoàn tất.
  it('holds a debit that VNPay reports as reversed', () => {
    const reversed = { ...params, vnp_ResponseCode: '99', vnp_TransactionStatus: '04' };
    expect(decideIpn(pending, reversed, true, now)).toEqual({ code: '00', review: true });
  });

  // PAY-7: gửi lại kết quả không mở lại giao dịch đã từ chối hoặc đã hủy. Nếu cổng lại báo đã thu thì
  // đó là tiền thật nên chuyển admin kiểm tra, không bỏ qua và không tự hoàn tất lịch.
  it.each(['FAILED', 'CANCELLED'] as const)('preserves final %s but flags a debit', (status) => {
    const final = { ...pending, status };
    const declined = { ...params, vnp_ResponseCode: '51', vnp_TransactionStatus: '02' };
    expect(decideIpn(final, declined, true, now)).toEqual({ code: '02' });
    expect(decideIpn(final, params, true, now)).toEqual({ code: '00', review: true });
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
