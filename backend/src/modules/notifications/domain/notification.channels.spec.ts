import { channelsFor, preferenceFor } from './notification.channels';

describe('notification channels', () => {
  const allOn = { visitReminder: true, quote: true, maintenanceDue: true };

  it('sends the welcome by email and booking updates by push, always in-app too', () => {
    expect(channelsFor('account.welcome', null)).toEqual(['REALTIME', 'EMAIL']);
    expect(channelsFor('booking.status_changed', null)).toEqual(['REALTIME', 'PUSH']);
    expect(channelsFor('booking.quote_proposed', allOn)).toEqual(['REALTIME', 'PUSH']);
  });

  it('keeps only the in-app entry when the kind is switched off', () => {
    expect(channelsFor('booking.visit_reminder', { ...allOn, visitReminder: false })).toEqual([
      'REALTIME',
    ]);
    expect(channelsFor('booking.quote_proposed', { ...allOn, quote: false })).toEqual(['REALTIME']);
    expect(channelsFor('device.maintenance_due', { ...allOn, maintenanceDue: false })).toEqual([
      'REALTIME',
    ]);
    // Another switch does not matter
    expect(channelsFor('booking.quote_proposed', { ...allOn, visitReminder: false })).toEqual([
      'REALTIME',
      'PUSH',
    ]);
  });

  it('cannot switch off the welcome and booking status updates', () => {
    expect(preferenceFor('account.welcome')).toBeUndefined();
    expect(preferenceFor('booking.status_changed')).toBeUndefined();
    const allOff = { visitReminder: false, quote: false, maintenanceDue: false };
    expect(channelsFor('booking.status_changed', allOff)).toEqual(['REALTIME', 'PUSH']);
  });
});
