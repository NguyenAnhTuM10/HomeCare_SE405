import { cancellationFee, hasTwoHoursRemaining, hasWaitedForNoShow } from './booking-change.policy';

describe('booking change policy', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  const twoHours = new Date('2026-12-12T12:00:00Z');

  it('allows changes at exactly two hours', () => {
    expect(hasTwoHoursRemaining(twoHours, now)).toBe(true);
    expect(hasTwoHoursRemaining(new Date(twoHours.getTime() - 1), now)).toBe(false);
  });

  it('charges after departure even at the free time boundary', () => {
    expect(
      cancellationFee('ASSIGNED', twoHours, 'CUSTOMER', 'CUSTOMER_CHANGED_MIND', true, 30000, now),
    ).toEqual({ amount: 0, technicianShare: 0, platformShare: 0 });
    expect(
      cancellationFee('EN_ROUTE', twoHours, 'CUSTOMER', 'CUSTOMER_CHANGED_MIND', true, 30003, now),
    ).toEqual({ amount: 30003, technicianShare: 24002, platformShare: 6001 });
  });

  it('charges a late customer cancellation without a technician share when unassigned', () => {
    expect(
      cancellationFee(
        'PENDING_DISPATCH',
        now,
        'CUSTOMER',
        'CUSTOMER_CHANGED_MIND',
        false,
        30000,
        now,
      ),
    ).toEqual({ amount: 30000, technicianShare: 0, platformShare: 30000 });
  });

  it('charges a no-show but not a system cancellation for a missing technician', () => {
    expect(
      cancellationFee('ARRIVED', now, 'TECHNICIAN', 'CUSTOMER_NO_SHOW', true, 30000, now).amount,
    ).toBe(30000);
    expect(
      cancellationFee('PENDING_DISPATCH', now, 'SYSTEM', 'NO_TECHNICIAN', false, 30000, now).amount,
    ).toBe(0);
  });

  it('permits no-show exactly after 15 minutes', () => {
    const arrivedAt = new Date('2026-12-12T09:45:00Z');
    expect(hasWaitedForNoShow(arrivedAt, now)).toBe(true);
    expect(hasWaitedForNoShow(new Date(arrivedAt.getTime() + 1), now)).toBe(false);
  });
});
