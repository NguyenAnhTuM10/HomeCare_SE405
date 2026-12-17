import { AppException } from '../../../common/http/app.exception';
import {
  assertReminderTransition,
  isReminderOverdue,
  toReminderStatusView,
} from './reminder.policy';

const NOW = new Date('2026-12-13T10:00:00.000Z');
const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('reminder policy (HC-23)', () => {
  it('never marks a done reminder overdue, even when its due date is long past', () => {
    expect(isReminderOverdue('DONE', dateOnly('2025-01-01'), NOW)).toBe(false);
  });

  it('does not mark a scheduled reminder overdue because a booking already exists', () => {
    expect(isReminderOverdue('SCHEDULED', dateOnly('2025-01-01'), NOW)).toBe(false);
  });

  it('marks only pending reminders past their due date as overdue', () => {
    expect(isReminderOverdue('PENDING', dateOnly('2026-12-12'), NOW)).toBe(true);
    expect(isReminderOverdue('PENDING', dateOnly('2026-12-13'), NOW)).toBe(false);
    expect(isReminderOverdue('PENDING', dateOnly('2026-12-20'), NOW)).toBe(false);
  });

  it('maps database statuses to the lowercase shape used by the app and mock', () => {
    expect(toReminderStatusView('PENDING')).toBe('pending');
    expect(toReminderStatusView('SCHEDULED')).toBe('scheduled');
    expect(toReminderStatusView('DONE')).toBe('done');
  });

  it('requires a booking id to schedule a reminder', () => {
    expect(() => assertReminderTransition('PENDING', 'SCHEDULED', undefined)).toThrow(AppException);
    try {
      assertReminderTransition('PENDING', 'SCHEDULED', undefined);
    } catch (error) {
      expect((error as AppException).code).toBe('PROFILE_REMINDER_BOOKING_REQUIRED');
    }
  });

  it('allows pending and scheduled reminders to finish, but done is final', () => {
    expect(() => assertReminderTransition('PENDING', 'DONE', undefined)).not.toThrow();
    expect(() => assertReminderTransition('SCHEDULED', 'DONE', undefined)).not.toThrow();
    expect(() => assertReminderTransition('PENDING', 'SCHEDULED', 'booking-id')).not.toThrow();

    for (const from of ['DONE', 'SCHEDULED'] as const) {
      expect(() => assertReminderTransition(from, 'SCHEDULED', 'booking-id')).toThrow(AppException);
    }
    expect(() => assertReminderTransition('DONE', 'DONE', undefined)).toThrow(AppException);
  });
});
