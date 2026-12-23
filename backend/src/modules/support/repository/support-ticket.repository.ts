/**
 * Layer repository (HC-59): the only place that queries `support_tickets`, `support_messages` and
 * `support_ticket_history`. Lists use the (time, id) order so cursors are stable.
 */
import { Injectable } from '@nestjs/common';
import type { SupportActorKind, SupportHandoffReason, SupportTicketStatus } from '@homecare/shared';
import type { Prisma, SupportMessage, SupportTicket } from '../../../generated/prisma/client';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

type TicketPosition = Pick<SupportTicket, 'lastMessageAt' | 'id'>;
type MessagePosition = Pick<SupportMessage, 'createdAt' | 'id'>;

@Injectable()
export class SupportTicketRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string, tx?: DbClient): Promise<SupportTicket | null> {
    return (tx ?? this.prisma).supportTicket.findUnique({ where: { id } });
  }

  /**
   * Reads the ticket and locks its row until the transaction ends, so changes to one ticket
   * (status, messages, bot replies) happen one after another, also across replicas.
   */
  async lockById(id: string, tx: DbClient): Promise<SupportTicket | null> {
    await tx.$queryRaw`SELECT id FROM support_tickets WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.supportTicket.findUnique({ where: { id } });
  }

  /** Most recent activity first; `before` excludes that ticket and everything more recent */
  list(
    where: Prisma.SupportTicketWhereInput,
    take: number,
    before: TicketPosition | null,
  ): Promise<SupportTicket[]> {
    return this.prisma.supportTicket.findMany({
      where: before
        ? {
            AND: [
              where,
              {
                OR: [
                  { lastMessageAt: { lt: before.lastMessageAt } },
                  { lastMessageAt: before.lastMessageAt, id: { lt: before.id } },
                ],
              },
            ],
          }
        : where,
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  findOne(where: Prisma.SupportTicketWhereInput): Promise<SupportTicket | null> {
    return this.prisma.supportTicket.findFirst({ where });
  }

  create(
    data: {
      customerId: string;
      bookingId: string | null;
      status: SupportTicketStatus;
      handoffReason: SupportHandoffReason | null;
      lastMessageAt: Date;
    },
    tx: DbClient,
  ): Promise<SupportTicket> {
    return tx.supportTicket.create({ data });
  }

  /**
   * HC-124: the ticket opened from a booking's review, straight in the staff queue. Returns null when that
   * review already opened one: ON CONFLICT DO NOTHING, because a unique violation aborts the transaction.
   */
  async createFromReviewIfNew(
    data: { customerId: string; bookingId: string; lastMessageAt: Date },
    tx: DbClient,
  ): Promise<SupportTicket | null> {
    const [created] = await tx.supportTicket.createManyAndReturn({
      data: { ...data, status: 'WAITING_STAFF', sourceReviewBookingId: data.bookingId },
      skipDuplicates: true,
    });
    return created ?? null;
  }

  update(
    id: string,
    data: Prisma.SupportTicketUncheckedUpdateInput,
    tx: DbClient,
  ): Promise<SupportTicket> {
    return tx.supportTicket.update({ where: { id }, data });
  }

  addHistory(
    data: {
      ticketId: string;
      fromStatus: SupportTicketStatus | null;
      toStatus: SupportTicketStatus;
      actorKind: SupportActorKind;
      actorId: string | null;
      reason: SupportHandoffReason | null;
    },
    tx: DbClient,
  ): Promise<unknown> {
    return tx.supportTicketHistory.create({ data });
  }

  addMessage(
    data: {
      ticketId: string;
      senderKind: SupportActorKind;
      senderId: string | null;
      body: string;
      replyToId?: string;
      createdAt: Date;
    },
    tx: DbClient,
  ): Promise<SupportMessage> {
    return tx.supportMessage.create({ data });
  }

  findMessageInTicket(ticketId: string, id: string, tx?: DbClient): Promise<SupportMessage | null> {
    return (tx ?? this.prisma).supportMessage.findFirst({ where: { ticketId, id } });
  }

  findBotReply(replyToId: string, tx: DbClient): Promise<SupportMessage | null> {
    return tx.supportMessage.findUnique({ where: { replyToId } });
  }

  /** Newest first; `before` excludes that message and everything newer */
  listMessagesNewestFirst(
    ticketId: string,
    take: number,
    before: MessagePosition | null,
  ): Promise<SupportMessage[]> {
    return this.prisma.supportMessage.findMany({
      where: before
        ? {
            ticketId,
            OR: [
              { createdAt: { lt: before.createdAt } },
              { createdAt: before.createdAt, id: { lt: before.id } },
            ],
          }
        : { ticketId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }
}
