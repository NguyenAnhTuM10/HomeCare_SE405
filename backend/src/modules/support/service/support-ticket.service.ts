/**
 * Layer service (HC-59): support tickets and the support chat. Spec: docs/specs/support.md.
 *
 * Customers see only their own tickets; staff (ADMIN) see all. Anyone else, or a ticket that is not
 * theirs, gets NOT_FOUND so ticket ids cannot be probed. Every change locks the ticket row and writes
 * status + history + audit + outbox in one transaction; socket events go out after the commit.
 *
 * The bot (HC-95) does not touch this module's code: it listens to `support.message_created` and calls
 * `postBotMessage` / `handoffToStaff` / `getBotContext`. Works in both process roles.
 */
import { Injectable, Logger } from '@nestjs/common';
import {
  CreateSupportTicketInput,
  ServerEvent,
  SupportActorKind,
  SupportBotHandoffReason,
  SupportHandoffReason,
  SupportMessage,
  SupportMessageCreatedEvent,
  SupportMessagePage,
  SupportMessagesQuery,
  SupportOutboxEvent,
  SupportTicket,
  SupportTicketPage,
  SupportTicketStatus,
  SupportTicketStatusChangedEvent,
  SupportTicketsQuery,
  UserRole,
} from '@homecare/shared';
import type {
  Prisma,
  SupportMessage as SupportMessageRow,
  SupportTicket as SupportTicketRow,
} from '../../../generated/prisma/client';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { BookingQueryService } from '../../booking';
import { RealtimeEmitter } from '../../realtime';
import { canTransition, initialStatus } from '../domain/support-ticket.state';
import { toSupportMessage, toSupportTicket } from '../mapper/support-ticket.mapper';
import { SupportTicketRepository } from '../repository/support-ticket.repository';
import { SupportBotSwitch } from './support-bot.switch';

/** Caller of the REST API. Only CUSTOMER and ADMIN reach the service (controller @Roles). */
export interface SupportCaller {
  id: string;
  role: UserRole;
}

interface Actor {
  kind: SupportActorKind;
  id: string | null;
  role: UserRole | null;
}

interface StatusChange {
  to: SupportTicketStatus;
  reason?: SupportHandoffReason;
  /** Extra columns written with the status */
  data?: Prisma.SupportTicketUncheckedUpdateInput;
}

const NOT_FOUND = 'Không tìm thấy yêu cầu hỗ trợ';

const isStaff = (caller: SupportCaller) => caller.role === 'ADMIN';
const AUDIT_ENTITY = 'support_ticket';

@Injectable()
export class SupportTicketService {
  private readonly logger = new Logger(SupportTicketService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tickets: SupportTicketRepository,
    private readonly bookings: BookingQueryService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly realtime: RealtimeEmitter,
    private readonly bot: SupportBotSwitch,
  ) {}

  /**
   * Opens a ticket with the customer's first message. Starts with the bot when one is running.
   * `opts.handoffReason` (bot only, not reachable over REST): the bot opens it straight in the staff
   * queue, as its `handoff_to_staff` tool does.
   */
  async create(
    customerId: string,
    input: CreateSupportTicketInput,
    opts: { handoffReason?: SupportBotHandoffReason } = {},
  ): Promise<SupportTicket> {
    const bookingId = input.bookingId?.toLowerCase() ?? null;
    if (bookingId && !(await this.bookings.isOwnedByCustomer(bookingId, customerId))) {
      throw AppException.notFound('Không tìm thấy lịch hẹn');
    }

    const byBot = opts.handoffReason !== undefined;
    const status = byBot ? 'WAITING_STAFF' : initialStatus(this.bot.enabled);
    const reason: SupportHandoffReason | null =
      opts.handoffReason ?? (status === 'BOT' ? null : 'NO_BOT');
    const opener: Actor = byBot
      ? { kind: 'BOT', id: null, role: null }
      : { kind: 'CUSTOMER', id: customerId, role: 'CUSTOMER' };
    const now = new Date();

    const ticket = await this.prisma.$transaction(async (tx) => {
      const row = await this.tickets.create(
        { customerId, bookingId, status, handoffReason: reason, lastMessageAt: now },
        tx,
      );
      await this.recordOpened(tx, row, opener, now, {
        senderKind: 'CUSTOMER',
        senderId: customerId,
        body: input.message,
      });
      return row;
    });
    return toSupportTicket(ticket, false);
  }

  /**
   * HC-124: opens the ticket of a review that needs staff (docs/specs/support.md section 3.1), never with the
   * bot. Not reachable over REST: the caller passes the booking's own customer. A booking gets at most one,
   * so calling again does nothing.
   */
  async openFromReview(input: {
    customerId: string;
    bookingId: string;
    message: string;
  }): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const ticket = await this.tickets.createFromReviewIfNew(
        { customerId: input.customerId, bookingId: input.bookingId, lastMessageAt: now },
        tx,
      );
      if (!ticket) return;
      await this.recordOpened(tx, ticket, { kind: 'SYSTEM', id: null, role: null }, now, {
        senderKind: 'SYSTEM',
        senderId: null,
        body: input.message,
      });
    });
  }

  async list(caller: SupportCaller, query: SupportTicketsQuery): Promise<SupportTicketPage> {
    const where: Prisma.SupportTicketWhereInput = {
      ...this.ownerFilter(caller),
      ...(query.status ? { status: query.status } : {}),
    };
    const before = query.before ? await this.tickets.findOne({ ...where, id: query.before }) : null;
    if (query.before && !before) throw AppException.notFound(NOT_FOUND);

    const rows = await this.tickets.list(where, query.limit + 1, before);
    const items = rows.slice(0, query.limit).map((row) => toSupportTicket(row, isStaff(caller)));
    return {
      items,
      nextCursor: rows.length > query.limit ? items[items.length - 1].id : null,
    };
  }

  async get(caller: SupportCaller, ticketId: string): Promise<SupportTicket> {
    return toSupportTicket(await this.findVisible(caller, ticketId), isStaff(caller));
  }

  async listMessages(
    caller: SupportCaller,
    ticketId: string,
    query: SupportMessagesQuery,
  ): Promise<SupportMessagePage> {
    const ticket = await this.findVisible(caller, ticketId);
    const before = query.before
      ? await this.tickets.findMessageInTicket(ticket.id, query.before)
      : null;
    if (query.before && !before) throw AppException.notFound('Không tìm thấy tin nhắn');

    const rows = await this.tickets.listMessagesNewestFirst(ticket.id, query.limit + 1, before);
    const items = rows.slice(0, query.limit).map(toSupportMessage);
    return {
      items,
      nextCursor: rows.length > query.limit ? items[items.length - 1].id : null,
    };
  }

  /**
   * A customer or staff message. The first staff message while the ticket is not IN_PROGRESS takes
   * it over: IN_PROGRESS, assigned to that staff member, the bot stops answering.
   */
  async send(caller: SupportCaller, ticketId: string, body: string): Promise<SupportMessage> {
    const actor = this.actorOf(caller);
    const now = new Date();

    const { ticket, message, changed } = await this.prisma.$transaction(async (tx) => {
      const locked = this.assertVisible(caller, await this.tickets.lockById(ticketId, tx));
      let ticket = this.assertOpen(locked);
      let changed = false;
      if (actor.kind === 'STAFF' && ticket.status !== 'IN_PROGRESS') {
        const takeover = ticket.status === 'BOT';
        ticket = await this.changeStatus(tx, ticket, actor, now, {
          to: 'IN_PROGRESS',
          reason: takeover ? 'STAFF_TAKEOVER' : undefined,
          data: {
            assigneeId: actor.id,
            ...(takeover ? { handoffReason: 'STAFF_TAKEOVER' as const } : {}),
          },
        });
        changed = true;
      }
      const message = await this.tickets.addMessage(
        { ticketId: ticket.id, senderKind: actor.kind, senderId: actor.id, body, createdAt: now },
        tx,
      );
      ticket = await this.tickets.update(ticket.id, { lastMessageAt: now }, tx);
      await this.enqueueMessageCreated(tx, ticket, message);
      return { ticket, message, changed };
    });

    await this.publishMessage(message);
    if (changed) await this.publishTicket(ticket);
    return toSupportMessage(message);
  }

  /** The customer asks for a person. Only changes a ticket the bot is handling; otherwise a no-op. */
  async requestStaff(caller: SupportCaller, ticketId: string): Promise<SupportTicket> {
    return this.handoff(ticketId, this.actorOf(caller), 'CUSTOMER_REQUEST', caller);
  }

  /** Closes the ticket (customer or staff). Closing a closed ticket returns it unchanged. */
  async resolve(caller: SupportCaller, ticketId: string): Promise<SupportTicket> {
    const actor = this.actorOf(caller);
    const now = new Date();
    const { ticket, changed } = await this.prisma.$transaction(async (tx) => {
      const ticket = this.assertVisible(caller, await this.tickets.lockById(ticketId, tx));
      if (ticket.status === 'RESOLVED') return { ticket, changed: false };
      return {
        ticket: await this.changeStatus(tx, ticket, actor, now, {
          to: 'RESOLVED',
          data: { resolvedAt: now },
        }),
        changed: true,
      };
    });
    if (changed) await this.publishTicket(ticket);
    return toSupportTicket(ticket, isStaff(caller));
  }

  /** Room rule for `ticket.watch`: customers their own tickets, staff any ticket. */
  async canWatch(user: SupportCaller, ticketId: string): Promise<boolean> {
    if (user.role !== 'CUSTOMER' && user.role !== 'ADMIN') return false;
    const ticket = await this.tickets.findById(ticketId);
    return !!ticket && (user.role === 'ADMIN' || ticket.customerId === user.id);
  }

  // ---- Bot API (HC-95). Called from outbox handlers: safe to call again with the same input. ----

  /**
   * Posts the bot's answer to one customer message. Returns the existing answer when that message
   * was already answered, and null (nothing saved) when the ticket is no longer with the bot.
   */
  async postBotMessage(input: {
    ticketId: string;
    replyToMessageId: string;
    body: string;
  }): Promise<SupportMessage | null> {
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const ticket = await this.tickets.lockById(input.ticketId, tx);
      if (!ticket) throw AppException.notFound(NOT_FOUND);
      const target = await this.tickets.findMessageInTicket(ticket.id, input.replyToMessageId, tx);
      if (target?.senderKind !== 'CUSTOMER') {
        throw AppException.notFound('Không tìm thấy tin nhắn của khách');
      }
      const existing = await this.tickets.findBotReply(target.id, tx);
      if (existing) return { message: existing, created: false };
      if (ticket.status !== 'BOT') return null;

      const message = await this.tickets.addMessage(
        {
          ticketId: ticket.id,
          senderKind: 'BOT',
          senderId: null,
          body: input.body,
          replyToId: input.replyToMessageId,
          createdAt: now,
        },
        tx,
      );
      const updated = await this.tickets.update(ticket.id, { lastMessageAt: now }, tx);
      await this.enqueueMessageCreated(tx, updated, message);
      return { message, created: true };
    });
    if (!result) return null;
    if (result.created) await this.publishMessage(result.message);
    return toSupportMessage(result.message);
  }

  /** The bot hands the ticket to staff. Only changes a ticket in status BOT; otherwise a no-op. */
  handoffToStaff(input: {
    ticketId: string;
    reason: SupportBotHandoffReason;
  }): Promise<SupportTicket> {
    return this.handoff(input.ticketId, { kind: 'BOT', id: null, role: null }, input.reason, null);
  }

  /** Ticket and its latest messages (oldest first) for the bot to answer; null when not found. */
  async getBotContext(
    ticketId: string,
    limit = 30,
  ): Promise<{ ticket: SupportTicket; messages: SupportMessage[] } | null> {
    const ticket = await this.tickets.findById(ticketId);
    if (!ticket) return null;
    const rows = await this.tickets.listMessagesNewestFirst(ticket.id, limit, null);
    return {
      ticket: toSupportTicket(ticket, true),
      messages: rows.reverse().map(toSupportMessage),
    };
  }

  // ---- internals ----

  /** History + audit + first message + outbox of a ticket just created, inside the caller's transaction */
  private async recordOpened(
    tx: DbClient,
    ticket: SupportTicketRow,
    opener: Actor,
    now: Date,
    firstMessage: { senderKind: SupportActorKind; senderId: string | null; body: string },
  ): Promise<void> {
    await this.tickets.addHistory(
      {
        ticketId: ticket.id,
        fromStatus: null,
        toStatus: ticket.status,
        actorKind: opener.kind,
        actorId: opener.id,
        reason: ticket.handoffReason,
      },
      tx,
    );
    await this.audit.record(
      {
        action: 'support.ticket_opened',
        entityType: AUDIT_ENTITY,
        entityId: ticket.id,
        actorId: opener.id,
        actorRole: opener.role,
        metadata: { status: ticket.status, bookingId: ticket.bookingId },
      },
      tx,
    );
    await this.enqueueStatusChanged(tx, ticket, null, ticket.handoffReason, now);
    const message = await this.tickets.addMessage(
      { ticketId: ticket.id, ...firstMessage, createdAt: now },
      tx,
    );
    await this.enqueueMessageCreated(tx, ticket, message);
  }

  private async handoff(
    ticketId: string,
    actor: Actor,
    reason: SupportHandoffReason,
    caller: SupportCaller | null,
  ): Promise<SupportTicket> {
    const now = new Date();
    const { ticket, changed } = await this.prisma.$transaction(async (tx) => {
      const locked = await this.tickets.lockById(ticketId, tx);
      const ticket = caller ? this.assertVisible(caller, locked) : locked;
      if (!ticket) throw AppException.notFound(NOT_FOUND);
      if (caller) this.assertOpen(ticket);
      if (ticket.status !== 'BOT') return { ticket, changed: false };
      return {
        ticket: await this.changeStatus(tx, ticket, actor, now, {
          to: 'WAITING_STAFF',
          reason,
          data: { handoffReason: reason },
        }),
        changed: true,
      };
    });
    if (changed) await this.publishTicket(ticket);
    return toSupportTicket(ticket, caller ? isStaff(caller) : true);
  }

  /** Status + history + audit + outbox, inside the caller's transaction */
  private async changeStatus(
    tx: DbClient,
    ticket: SupportTicketRow,
    actor: Actor,
    now: Date,
    change: StatusChange,
  ): Promise<SupportTicketRow> {
    if (!canTransition(ticket.status, change.to)) {
      // Callers only ask for allowed changes; reaching this is a bug, not a user error
      throw new Error(`Support ticket ${ticket.id}: ${ticket.status} -> ${change.to} not allowed`);
    }
    const updated = await this.tickets.update(ticket.id, { ...change.data, status: change.to }, tx);
    const reason = change.reason ?? null;
    await this.tickets.addHistory(
      {
        ticketId: ticket.id,
        fromStatus: ticket.status,
        toStatus: change.to,
        actorKind: actor.kind,
        actorId: actor.id,
        reason,
      },
      tx,
    );
    await this.audit.record(
      {
        action: `support.ticket_${change.to.toLowerCase()}`,
        entityType: AUDIT_ENTITY,
        entityId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        metadata: { from: ticket.status, to: change.to, reason },
      },
      tx,
    );
    await this.enqueueStatusChanged(tx, updated, ticket.status, reason, now);
    return updated;
  }

  private async enqueueStatusChanged(
    tx: DbClient,
    ticket: SupportTicketRow,
    from: SupportTicketStatus | null,
    reason: SupportHandoffReason | null,
    now: Date,
  ): Promise<void> {
    const payload: SupportTicketStatusChangedEvent = {
      ticketId: ticket.id,
      customerId: ticket.customerId,
      from,
      to: ticket.status,
      reason,
      occurredAt: now.toISOString(),
    };
    await this.outbox.enqueue(tx, {
      type: SupportOutboxEvent.TICKET_STATUS_CHANGED,
      aggregateType: AUDIT_ENTITY,
      aggregateId: ticket.id,
      payload,
    });
  }

  private async enqueueMessageCreated(
    tx: DbClient,
    ticket: SupportTicketRow,
    message: SupportMessageRow,
  ): Promise<void> {
    const payload: SupportMessageCreatedEvent = {
      ticketId: ticket.id,
      messageId: message.id,
      customerId: ticket.customerId,
      bookingId: ticket.bookingId,
      senderKind: message.senderKind,
      ticketStatus: ticket.status,
      occurredAt: message.createdAt.toISOString(),
    };
    await this.outbox.enqueue(tx, {
      type: SupportOutboxEvent.MESSAGE_CREATED,
      aggregateType: AUDIT_ENTITY,
      aggregateId: ticket.id,
      payload,
    });
  }

  private actorOf(caller: SupportCaller): Actor {
    return caller.role === 'ADMIN'
      ? { kind: 'STAFF', id: caller.id, role: 'ADMIN' }
      : { kind: 'CUSTOMER', id: caller.id, role: caller.role };
  }

  private ownerFilter(caller: SupportCaller): Prisma.SupportTicketWhereInput {
    return caller.role === 'ADMIN' ? {} : { customerId: caller.id };
  }

  private async findVisible(caller: SupportCaller, ticketId: string): Promise<SupportTicketRow> {
    return this.assertVisible(caller, await this.tickets.findById(ticketId));
  }

  private assertVisible(caller: SupportCaller, ticket: SupportTicketRow | null): SupportTicketRow {
    if (!ticket || (caller.role !== 'ADMIN' && ticket.customerId !== caller.id)) {
      throw AppException.notFound(NOT_FOUND);
    }
    return ticket;
  }

  private assertOpen(ticket: SupportTicketRow): SupportTicketRow {
    if (ticket.status === 'RESOLVED') {
      throw AppException.conflict(
        'SUPPORT_TICKET_RESOLVED',
        'Yêu cầu hỗ trợ đã đóng, vui lòng tạo yêu cầu mới',
      );
    }
    return ticket;
  }

  /** The change is already saved: a failed emit is only logged, clients reload over REST */
  private async publishMessage(message: SupportMessageRow): Promise<void> {
    await this.emit(
      message.ticketId,
      ServerEvent.SUPPORT_MESSAGE_CREATED,
      toSupportMessage(message),
    );
  }

  /** The room includes the customer: no staff identity in the payload, staff reload over REST */
  private async publishTicket(ticket: SupportTicketRow): Promise<void> {
    await this.emit(ticket.id, ServerEvent.SUPPORT_TICKET_UPDATED, toSupportTicket(ticket, false));
  }

  private async emit(ticketId: string, event: ServerEvent, payload: object): Promise<void> {
    try {
      await this.realtime.emitToTicket(ticketId, event, payload);
    } catch (err) {
      this.logger.warn(`Could not emit ${event}: ${(err as Error).message}`);
    }
  }
}
