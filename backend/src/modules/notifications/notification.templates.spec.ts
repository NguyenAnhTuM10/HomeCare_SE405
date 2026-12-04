import { notifiesOnStatus, render } from './notification.templates';

describe('notification templates', () => {
  it('words a booking status differently for the customer and the technician', () => {
    const data = { bookingId: 'b1', code: 'HC-001', status: 'ASSIGNED' };
    expect(render('booking.status_changed', { ...data, audience: 'CUSTOMER' }).body).toBe(
      'Đơn HC-001 đã được gán kỹ thuật viên.',
    );
    expect(render('booking.status_changed', { ...data, audience: 'TECHNICIAN' }).body).toBe(
      'Bạn được giao đơn HC-001.',
    );
  });

  it.each([
    ['CUSTOMER', 'ASSIGNED', true],
    ['CUSTOMER', 'EN_ROUTE', true],
    ['CUSTOMER', 'ARRIVED', true],
    ['CUSTOMER', 'WORK_DONE', true],
    ['CUSTOMER', 'CANCELLED', true],
    ['CUSTOMER', 'PENDING_DISPATCH', false],
    ['CUSTOMER', 'COMPLETED', false],
    ['TECHNICIAN', 'ASSIGNED', true],
    ['TECHNICIAN', 'CANCELLED', true],
    ['TECHNICIAN', 'EN_ROUTE', false],
  ] as const)('notifies the %s on %s: %s', (audience, status, expected) => {
    expect(notifiesOnStatus(audience, status)).toBe(expected);
  });

  it('shows the visit time in Vietnam time', () => {
    const { body } = render('booking.visit_reminder', {
      bookingId: 'b1',
      code: 'HC-001',
      scheduledAt: '2026-12-10T02:30:00.000Z',
    });
    expect(body).toContain('09:30');
    expect(body).toContain('10/12/2026');
  });
});
