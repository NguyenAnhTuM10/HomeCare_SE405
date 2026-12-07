import type { BookingStatus } from '@homecare/shared';
import type { BookingChatContext } from '../../booking';
import {
  CHAT_OPEN_AFTER_COMPLETION_MS,
  CHAT_VISIBLE_TO_TECHNICIAN_MS,
  resolveChatAccess,
} from './chat-access';

const CUSTOMER = 'customer-id';
const TECHNICIAN = 'technician-id';
const now = new Date('2026-12-05T10:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

const booking = (status: BookingStatus, endedAt: Date | null = null): BookingChatContext => ({
  customerId: CUSTOMER,
  technicianId: TECHNICIAN,
  status,
  endedAt,
});

const modes = (context: BookingChatContext | null) => ({
  customer: resolveChatAccess(context, CUSTOMER, now)?.mode ?? null,
  technician: resolveChatAccess(context, TECHNICIAN, now)?.mode ?? null,
});

describe('resolveChatAccess', () => {
  it.each<BookingStatus>(['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'WORK_DONE'])(
    'opens the chat to both sides while %s',
    (status) => {
      expect(modes(booking(status))).toEqual({ customer: 'OPEN', technician: 'OPEN' });
    },
  );

  it('has no chat while waiting for dispatch', () => {
    expect(modes(booking('PENDING_DISPATCH'))).toEqual({ customer: null, technician: null });
  });

  it('has no chat before a technician is assigned, or for a missing booking', () => {
    expect(modes({ ...booking('PENDING_DISPATCH'), technicianId: null })).toEqual({
      customer: null,
      technician: null,
    });
    expect(modes(null)).toEqual({ customer: null, technician: null });
  });

  it('keeps a completed chat open for 24 hours, read-only to day 7, then hides it from the technician', () => {
    const day = CHAT_OPEN_AFTER_COMPLETION_MS;
    const week = CHAT_VISIBLE_TO_TECHNICIAN_MS;

    expect(modes(booking('COMPLETED', ago(day)))).toEqual({
      customer: 'OPEN',
      technician: 'OPEN',
    });
    expect(modes(booking('COMPLETED', ago(day + 1)))).toEqual({
      customer: 'READ_ONLY',
      technician: 'READ_ONLY',
    });
    expect(modes(booking('COMPLETED', ago(week)))).toEqual({
      customer: 'READ_ONLY',
      technician: 'READ_ONLY',
    });
    expect(modes(booking('COMPLETED', ago(week + 1)))).toEqual({
      customer: 'READ_ONLY',
      technician: null,
    });
  });

  it('makes a cancelled chat read-only at once and hides it from the technician after 7 days', () => {
    expect(modes(booking('CANCELLED', now))).toEqual({
      customer: 'READ_ONLY',
      technician: 'READ_ONLY',
    });
    expect(modes(booking('CANCELLED', ago(CHAT_VISIBLE_TO_TECHNICIAN_MS + 1)))).toEqual({
      customer: 'READ_ONLY',
      technician: null,
    });
  });

  it('treats an ended booking without an end time as long ended', () => {
    expect(modes(booking('COMPLETED', null))).toEqual({ customer: 'READ_ONLY', technician: null });
  });

  it('has no chat for anyone when a booking is cancelled after its technician dropped out', () => {
    expect(modes({ ...booking('CANCELLED', now), technicianId: null })).toEqual({
      customer: null,
      technician: null,
    });
  });

  it('refuses anyone who is not the customer or the current technician', () => {
    expect(resolveChatAccess(booking('ASSIGNED'), 'someone-else', now)).toBeNull();
  });

  it('tells the caller which side they are on', () => {
    expect(resolveChatAccess(booking('ASSIGNED'), TECHNICIAN, now)).toEqual({
      mode: 'OPEN',
      role: 'TECHNICIAN',
      customerId: CUSTOMER,
      technicianId: TECHNICIAN,
    });
  });
});
