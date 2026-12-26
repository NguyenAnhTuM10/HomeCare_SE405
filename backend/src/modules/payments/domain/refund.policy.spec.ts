import {
  canClaimManualRefund,
  canRefundToWallet,
  canSendGatewayRequest,
  fitsRefundLimit,
  manualRefundReference,
  refundDestination,
  technicianRefundShare,
  walletRefundReference,
} from './refund.policy';

describe('refund policy', () => {
  it('vào Ví chỉ khi khoản hoàn chưa đi đường nào khác', () => {
    const fresh = { gatewayRequestedAt: null, manualClaimedBy: null };
    expect(canRefundToWallet(fresh)).toBe(true);
    expect(canRefundToWallet({ ...fresh, gatewayRequestedAt: new Date() })).toBe(false);
    expect(canRefundToWallet({ ...fresh, manualClaimedBy: 'admin' })).toBe(false);
  });

  it('đọc được tiền đã đi đâu từ mã tham chiếu', () => {
    expect(refundDestination('GATEWAY', walletRefundReference('r1'))).toBe('WALLET');
    expect(refundDestination('GATEWAY', manualRefundReference('FT1'))).toBe('BANK_TRANSFER');
    expect(refundDestination('GATEWAY', '14226112')).toBe('GATEWAY');
    expect(refundDestination('CASH', null)).toBe('VOUCHER');
  });

  it('recovers the full earning across partial refunds with rounding', () => {
    const shares = [0, 1, 2].map((previous) => technicianRefundShare(7, 9, previous * 3, 3));
    expect(shares).toEqual([2, 2, 3]);
  });

  // R2: lấy lần gửi mới nhất và thử đúng hai phía của mốc 1 phút, kể cả khi chưa từng gửi.
  it.each([true, false])('uses the correct claim deadline (gateway requested: %s)', (requested) => {
    const start = new Date('2026-12-07T12:00:00Z');
    const refund = {
      createdAt: requested ? new Date(start.getTime() - 120_000) : start,
      gatewayRequestedAt: requested ? start : null,
    };
    expect(canClaimManualRefund(refund, new Date(start.getTime() + 59_999))).toBe(false);
    expect(canClaimManualRefund(refund, new Date(start.getTime() + 60_000))).toBe(true);
  });

  // Lệnh treo quá 30 giây bị bỏ, sớm hơn hẳn mốc 1 phút cho phép admin nhận xử lý.
  it('drops a prepared gateway request after 30 seconds', () => {
    const requestedAt = new Date('2026-12-07T12:00:00Z');
    expect(canSendGatewayRequest(requestedAt, requestedAt.getTime() + 29_999)).toBe(true);
    expect(canSendGatewayRequest(requestedAt, requestedAt.getTime() + 30_000)).toBe(false);
  });

  it('counts pending reservations towards the remaining refundable amount', () => {
    const reserved = 60 + 30; // 60 VND đã hoàn và 30 VND đang chờ cổng xác nhận.
    expect(fitsRefundLimit(10, 100, reserved)).toBe(true);
    expect(fitsRefundLimit(11, 100, reserved)).toBe(false);
    expect(fitsRefundLimit(1, 100, 100)).toBe(false);
  });
});
