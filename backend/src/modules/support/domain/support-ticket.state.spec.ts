import type { SupportTicketStatus } from '@homecare/shared';
import { canTransition, initialStatus } from './support-ticket.state';

describe('support ticket status table', () => {
  it.each<[SupportTicketStatus, SupportTicketStatus]>([
    ['BOT', 'WAITING_STAFF'],
    ['BOT', 'IN_PROGRESS'],
    ['BOT', 'RESOLVED'],
    ['WAITING_STAFF', 'IN_PROGRESS'],
    ['WAITING_STAFF', 'RESOLVED'],
    ['IN_PROGRESS', 'RESOLVED'],
  ])('allows %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  it.each<[SupportTicketStatus, SupportTicketStatus]>([
    ['WAITING_STAFF', 'BOT'],
    ['IN_PROGRESS', 'BOT'],
    ['IN_PROGRESS', 'WAITING_STAFF'],
    ['RESOLVED', 'BOT'],
    ['RESOLVED', 'WAITING_STAFF'],
    ['RESOLVED', 'IN_PROGRESS'],
    ['BOT', 'BOT'],
  ])('refuses %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });

  it('starts with the bot only when one is running', () => {
    expect(initialStatus(true)).toBe('BOT');
    expect(initialStatus(false)).toBe('WAITING_STAFF');
  });
});
