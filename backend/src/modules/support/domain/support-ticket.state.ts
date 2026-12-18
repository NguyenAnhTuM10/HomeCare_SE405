/**
 * Layer domain (HC-59): status table of a support ticket. Pure functions, no database.
 * Spec: docs/specs/support.md section 6.
 *
 *   BOT ──► WAITING_STAFF ──► IN_PROGRESS ──► RESOLVED
 *    └──────────────────────────┘  (staff answer while the bot is in charge)
 *   any status except RESOLVED ──► RESOLVED
 */
import type { SupportTicketStatus } from '@homecare/shared';

const NEXT: Record<SupportTicketStatus, readonly SupportTicketStatus[]> = {
  BOT: ['WAITING_STAFF', 'IN_PROGRESS', 'RESOLVED'],
  WAITING_STAFF: ['IN_PROGRESS', 'RESOLVED'],
  IN_PROGRESS: ['RESOLVED'],
  RESOLVED: [],
};

export function canTransition(from: SupportTicketStatus, to: SupportTicketStatus): boolean {
  return NEXT[from].includes(to);
}

/** Status a new ticket starts in: the bot answers first when one is running */
export function initialStatus(botEnabled: boolean): SupportTicketStatus {
  return botEnabled ? 'BOT' : 'WAITING_STAFF';
}
