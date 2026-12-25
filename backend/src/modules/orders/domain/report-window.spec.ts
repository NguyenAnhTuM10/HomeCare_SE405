/** Tiền chỉ tới người bán khi hết hạn báo lỗi và không có yêu cầu trả hàng đang mở. */
import { isHeld, isPayoutDue, reportDeadline } from './report-window';

const delivered = new Date('2026-12-01T00:00:00Z');
const order = {
  status: 'DELIVERED' as const,
  heldForReturn: false,
  reportUntil: reportDeadline('SHOP', delivered),
  returnRequest: null,
};
const after = new Date('2026-12-08T00:00:00Z');

describe('report window', () => {
  it('đồ mới 7 ngày, đồ cũ 3 ngày', () => {
    expect(reportDeadline('SHOP', delivered).toISOString()).toBe('2026-12-08T00:00:00.000Z');
    expect(reportDeadline('RESALE', delivered).toISOString()).toBe('2026-12-04T00:00:00.000Z');
  });

  it('giải ngân đúng lúc hết hạn, không sớm hơn', () => {
    expect(isPayoutDue(order, new Date(after.getTime() - 1))).toBe(false);
    expect(isPayoutDue(order, after)).toBe(true);
  });

  it.each(['OPEN', 'REVIEWING', 'RETURNING', 'REFUNDING', 'REFUNDED'] as const)(
    'giữ tiền khi yêu cầu trả hàng ở %s',
    (status) => {
      expect(isHeld({ heldForReturn: false, returnRequest: { status } })).toBe(true);
      expect(isPayoutDue({ ...order, returnRequest: { status } }, after)).toBe(false);
    },
  );

  it('yêu cầu bị bác thì tiền đi tiếp, đơn chưa giao thì không', () => {
    expect(isPayoutDue({ ...order, returnRequest: { status: 'REJECTED' } }, after)).toBe(true);
    expect(isPayoutDue({ ...order, status: 'SHIPPING' }, after)).toBe(false);
  });
});
