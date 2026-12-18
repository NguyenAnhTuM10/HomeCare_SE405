/** Layer mapper (HC-59): database rows → what the app and the admin console receive. */
import type { SupportActorKind, SupportMessage, SupportTicket } from '@homecare/shared';
import type {
  SupportMessage as SupportMessageRow,
  SupportTicket as SupportTicketRow,
} from '../../../generated/prisma/client';

/** `showAssignee` false for customers: they never see which staff member handles the ticket */
export function toSupportTicket(row: SupportTicketRow, showAssignee: boolean): SupportTicket {
  return {
    id: row.id,
    customerId: row.customerId,
    bookingId: row.bookingId,
    status: row.status,
    handoffReason: row.handoffReason,
    assigneeId: showAssignee ? row.assigneeId : null,
    lastMessageAt: row.lastMessageAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toSupportMessage(row: SupportMessageRow): SupportMessage {
  return {
    id: row.id,
    ticketId: row.ticketId,
    senderKind: row.senderKind as SupportActorKind,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}
