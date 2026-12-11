import { fitsRefundLimit, technicianRefundShare } from './refund.policy';

describe('refund policy', () => {
  it('recovers the full earning across partial refunds with rounding', () => {
    const shares = [0, 1, 2].map((previous) => technicianRefundShare(7, 9, previous * 3, 3));
    expect(shares).toEqual([2, 2, 3]);
  });

  it('counts pending reservations towards the remaining refundable amount', () => {
    const reserved = 60 + 30; // 60 VND đã hoàn và 30 VND đang chờ cổng xác nhận.
    expect(fitsRefundLimit(10, 100, reserved)).toBe(true);
    expect(fitsRefundLimit(11, 100, reserved)).toBe(false);
    expect(fitsRefundLimit(1, 100, 100)).toBe(false);
  });
});
