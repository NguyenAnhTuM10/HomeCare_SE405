import {
  isMaintenanceDue,
  maintenanceDueDate,
  overdueDays,
  reminderSourceKey,
} from './maintenance-schedule';

describe('maintenance schedule (HC-70)', () => {
  it('adds the device type cycle to lastServicedAt and drops the time part', () => {
    const due = maintenanceDueDate(
      {
        createdAt: new Date('2026-01-01T10:00:00.000Z'),
        lastServicedAt: new Date('2026-09-01T15:30:00.000Z'),
      },
      90,
    );
    expect(due.toISOString()).toBe('2026-11-30T00:00:00.000Z');
  });

  it('falls back to createdAt when the device was never serviced', () => {
    const due = maintenanceDueDate(
      { createdAt: new Date('2026-01-01T10:00:00.000Z'), lastServicedAt: null },
      180,
    );
    expect(due.toISOString()).toBe('2026-06-30T00:00:00.000Z');
  });

  it('treats a reminder as due on or after its due date (UTC day)', () => {
    const due = new Date('2026-12-22T00:00:00.000Z');
    expect(isMaintenanceDue(due, new Date('2026-12-21T23:59:59.000Z'))).toBe(false);
    expect(isMaintenanceDue(due, new Date('2026-12-22T00:00:01.000Z'))).toBe(true);
    expect(isMaintenanceDue(due, new Date('2026-12-28T05:00:00.000Z'))).toBe(true);
    expect(overdueDays(due, new Date('2026-12-28T05:00:00.000Z'))).toBe(6);
    expect(overdueDays(due, new Date('2026-12-22T00:00:01.000Z'))).toBe(0);
  });

  it('builds the same idempotent source key for the same device and due date', () => {
    const due = new Date('2026-12-22T00:00:00.000Z');
    expect(reminderSourceKey('d1', due)).toBe('auto:d1:2026-12-22');
    expect(reminderSourceKey('d1', due)).toBe(
      reminderSourceKey('d1', new Date('2026-12-22T00:00:00.000Z')),
    );
  });
});
