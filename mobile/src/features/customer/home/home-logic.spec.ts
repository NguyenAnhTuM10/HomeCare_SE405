/// <reference types="jest" />
import type { CustomerHomeOverview, PurchaseOrder } from '@homecare/shared';
import { greeting, todayItems, when } from './home-logic';

const now = Date.parse('2026-12-24T10:00:00Z');
const booking = (id: string, status: string) =>
  ({
    id,
    status,
    serviceTitle: 'Vệ sinh máy lạnh',
    scheduledStart: '2026-12-25T02:00:00Z',
  }) as never;
const overview = (patch: Partial<CustomerHomeOverview>) =>
  ({ trackedBooking: null, upcomingBookings: [], alerts: [], ...patch }) as CustomerHomeOverview;
const purchase = (id: string, status: string, holdUntil = '2026-12-24T10:10:00Z') =>
  ({
    id: 'order-' + id,
    holdUntil,
    groups: [{ id, status, returnRequest: null, items: [{ title: 'Robot' }, { title: 'Khăn' }] }],
  }) as unknown as PurchaseOrder;
const alert = { id: 'a', title: 'Máy giặt quá hạn', description: '170 ngày' } as never;

describe('việc của nhà mình', () => {
  it('việc gấp lên trước và tối đa ba việc', () => {
    const items = todayItems(
      overview({ trackedBooking: booking('b1', 'EN_ROUTE'), alerts: [alert] }),
      [
        purchase('ship', 'SHIPPING'),
        purchase('pay', 'PENDING_PAYMENT'),
        purchase('got', 'DELIVERED'),
      ],
      now,
    );
    expect(items.map(({ key }) => key)).toEqual(['b1', 'got', 'pay']);
    expect(items[0]!.href.pathname).toBe('/customer/tracking');
    expect(items[1]!.line).toBe('Robot và 1 món khác');
  });

  it('bỏ đơn hết giờ giữ, đơn đã xong và không lặp lịch đang theo dõi', () => {
    const tracked = booking('b1', 'ASSIGNED');
    const items = todayItems(
      overview({
        trackedBooking: tracked,
        upcomingBookings: [tracked, booking('b2', 'PENDING_DISPATCH')],
      }),
      [
        purchase('old', 'PENDING_PAYMENT', '2026-12-24T09:00:00Z'),
        purchase('done', 'COMPLETED'),
        purchase('paid', 'AWAITING_PICKUP'),
      ],
      now,
    );
    expect(items.map(({ key }) => key)).toEqual(['b1', 'b2', 'paid']);
  });

  it('chưa tải được gì thì không có việc nào', () => {
    expect(todayItems(undefined, undefined, now)).toEqual([]);
  });

  it('ngày giờ đọc như người nói, theo giờ Việt Nam', () => {
    expect(when('2026-12-24T10:43:00Z', now)).toBe('17:43 hôm nay');
    expect(when('2026-12-24T18:00:00Z', now)).toBe('01:00 ngày mai');
    expect(when('2026-12-27T02:00:00Z', now)).toBe('09:00 chủ nhật, 27/12');
  });

  it('chào theo giờ Việt Nam', () => {
    expect(greeting('Khang', new Date('2026-12-24T01:00:00Z'))).toBe('Chào buổi sáng, Khang');
    expect(greeting('Khang', new Date('2026-12-24T12:00:00Z'))).toBe('Chào buổi tối, Khang');
  });
});
