import { fromPushData, notificationTarget } from './notification-target';

const BOOKING = '01938a5e-7c2a-7bb1-9d41-1a2b3c4d5e6f';

describe('notificationTarget', () => {
  it('opens the booking in "Lịch của tôi" for customers', () => {
    for (const type of [
      'booking.status_changed',
      'booking.visit_reminder',
      'booking.quote_proposed',
    ]) {
      expect(notificationTarget('CUSTOMER', { type, data: { bookingId: BOOKING } })).toEqual({
        pathname: '/customer/schedule',
        params: { bookingId: BOOKING },
      });
    }
  });

  it('opens a cancelled booking too for customers', () => {
    expect(
      notificationTarget('CUSTOMER', {
        type: 'booking.status_changed',
        data: { bookingId: BOOKING, status: 'CANCELLED', audience: 'CUSTOMER' },
      }),
    ).toEqual({ pathname: '/customer/schedule', params: { bookingId: BOOKING } });
  });

  it('opens the job for technicians, the job list when it was cancelled', () => {
    expect(
      notificationTarget('TECHNICIAN', {
        type: 'booking.status_changed',
        data: { bookingId: BOOKING, status: 'ASSIGNED', audience: 'TECHNICIAN' },
      }),
    ).toEqual({ pathname: '/technician/jobs/[bookingId]', params: { bookingId: BOOKING } });
    expect(
      notificationTarget('TECHNICIAN', {
        type: 'booking.status_changed',
        data: { bookingId: BOOKING, status: 'CANCELLED', audience: 'TECHNICIAN' },
      }),
    ).toEqual({ pathname: '/technician/jobs' });
  });

  it('opens the offered job for technicians only (HC-97)', () => {
    const offer = (data: Record<string, unknown>) => ({ type: 'dispatch.offer_created', data });
    const data = { bookingId: BOOKING, offerId: 'o1', expiresAt: '2026-12-19T02:01:30.000Z' };
    expect(notificationTarget('TECHNICIAN', offer(data))).toEqual({
      pathname: '/technician/jobs/[bookingId]',
      params: { bookingId: BOOKING },
    });
    expect(notificationTarget('CUSTOMER', offer(data))).toBeNull();
    expect(notificationTarget('TECHNICIAN', offer({ offerId: 'o1' }))).toBeNull();
  });

  it('opens the devices screen for maintenance reminders, customers only', () => {
    const due = {
      type: 'device.maintenance_due',
      data: { deviceId: 'd1', deviceName: 'Máy lạnh' },
    };
    expect(notificationTarget('CUSTOMER', due)).toEqual({ pathname: '/devices' });
    expect(notificationTarget('TECHNICIAN', due)).toBeNull();
  });

  it('opens the payment screen of the booking for cash collected, customers only (HC-105)', () => {
    const cash = { type: 'payment.cash_collected', data: { bookingId: BOOKING, amount: 215000 } };
    expect(notificationTarget('CUSTOMER', cash)).toEqual({
      pathname: '/customer/payment',
      params: { bookingId: BOOKING },
    });
    expect(notificationTarget('TECHNICIAN', cash)).toBeNull();
    expect(
      notificationTarget('CUSTOMER', { type: 'payment.cash_collected', data: { amount: 1 } }),
    ).toBeNull();
  });

  it('opens nothing without a usable booking id, for welcome or unknown types', () => {
    expect(notificationTarget('CUSTOMER', { type: 'booking.status_changed', data: {} })).toBeNull();
    expect(
      notificationTarget('CUSTOMER', { type: 'booking.quote_proposed', data: { bookingId: 42 } }),
    ).toBeNull();
    expect(
      notificationTarget('CUSTOMER', { type: 'account.welcome', data: { fullName: 'An' } }),
    ).toBeNull();
    expect(
      notificationTarget('CUSTOMER', { type: 'complaint.updated', data: { bookingId: BOOKING } }),
    ).toBeNull();
    expect(notificationTarget('CUSTOMER', { type: null, data: { bookingId: BOOKING } })).toBeNull();
  });
});

describe('fromPushData', () => {
  it('reads notificationId and type from the push data (notifications.md 4.5)', () => {
    const data = {
      bookingId: BOOKING,
      status: 'EN_ROUTE',
      audience: 'CUSTOMER',
      notificationId: 'n1',
      type: 'booking.status_changed',
    };
    expect(fromPushData(data)).toEqual({ id: 'n1', type: 'booking.status_changed', data });
  });

  it('tolerates pushes without them', () => {
    expect(fromPushData({ notificationId: 7 })).toEqual({
      id: null,
      type: null,
      data: { notificationId: 7 },
    });
  });
});
// PAY-6: kết luận mở đúng màn dù đến từ push hay danh sách Chuông.
it('mở kết luận tiền mặt theo đúng người nhận', () => {
  const bookingId = '019a6123-4567-7abc-8def-0123456789ab';
  const customer = {
    type: 'payment.cash_decided',
    data: { bookingId, amount: 215000, decision: 'PAID', recipient: 'CUSTOMER' },
  };
  const technician = { ...customer, data: { ...customer.data, recipient: 'TECHNICIAN' } };
  expect(notificationTarget('CUSTOMER', customer)).toEqual({
    pathname: '/customer/payment',
    params: { bookingId },
  });
  expect(notificationTarget('TECHNICIAN', technician)).toEqual({
    pathname: '/technician/jobs/[bookingId]',
    params: { bookingId },
  });
  expect(notificationTarget('CUSTOMER', technician)).toBeNull();
  expect(notificationTarget('TECHNICIAN', customer)).toBeNull();
  expect(
    notificationTarget('CUSTOMER', { ...customer, data: { recipient: 'CUSTOMER' } }),
  ).toBeNull();
});
