import { HttpStatus, Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  bookingAddressFieldsSchema,
  bookingCreatedSchema,
  bookingRescheduledSchema,
  dispatchDecisionSchema,
  dispatchOfferCreatedSchema,
} from '@homecare/shared';
import { AuditService } from '../../common/audit/audit.service';
import { AppException } from '../../common/http/app.exception';
import { OutboxService } from '../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../common/prisma/prisma.service';
import { dispatchHistory, lockDispatchBooking } from '../booking';
import { dispatchDomain } from '../catalog';
import { dispatchBlocks } from '../payments';
import { rank, type Candidate } from '../recommendation';
import { dispatchCandidates } from '../technician';

const OFFER = 'dispatch.offer_created';
const MANUAL = 'dispatch.manual_required';
const OFFER_MS = 10 * 60_000;
const EMERGENCY_OFFER_MS = 90_000;

function invalidEvent() {
  return new AppException(
    'VALIDATION_FAILED',
    'Sự kiện điều phối không hợp lệ',
    HttpStatus.BAD_REQUEST,
  );
}

@Injectable()
export class DispatchHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  @OnEvent('booking.created', { suppressErrors: false })
  async created(payload: unknown) {
    const event = bookingCreatedSchema.safeParse(payload);
    if (!event.success) throw invalidEvent();
    await this.dispatch(event.data.bookingId, 0);
  }

  @OnEvent('booking.rescheduled', { suppressErrors: false })
  async rescheduled(payload: unknown) {
    const event = bookingRescheduledSchema.safeParse(payload);
    if (!event.success) throw invalidEvent();
    if (event.data.redispatchRequired)
      await this.dispatch(event.data.bookingId, event.data.version);
  }

  private async dispatch(bookingId: string, version: number) {
    await this.prisma.$transaction(async (tx) => {
      const booking = await lockDispatchBooking(tx, bookingId, version);
      if (!booking) return;
      // Under the booking lock, the immutable decision also covers empty results and declined offers.
      const previous = await tx.auditLog.findFirst({
        where: {
          entityType: 'booking',
          entityId: bookingId,
          action: { in: [OFFER, MANUAL] },
          metadata: { path: ['version'], equals: version },
        },
        select: { id: true },
      });
      if (
        previous ||
        (await tx.dispatchOffer.findFirst({
          where: { bookingId, status: 'PENDING' },
          select: { id: true },
        }))
      )
        return;
      const decision = dispatchDecisionSchema.parse({ bookingId, version });
      const winner = await choose(tx, booking);
      let payload: typeof decision | ReturnType<typeof dispatchOfferCreatedSchema.parse> = decision;
      if (winner) {
        const ttl = booking.statusHistory.length ? EMERGENCY_OFFER_MS : OFFER_MS;
        const offer = await tx.dispatchOffer.create({
          data: { bookingId, technicianId: winner.id, expiresAt: new Date(Date.now() + ttl) },
        });
        payload = dispatchOfferCreatedSchema.parse({
          ...decision,
          technicianId: offer.technicianId,
          offerId: offer.id,
          expiresAt: offer.expiresAt.toISOString(),
        });
      }
      const action = winner ? OFFER : MANUAL;
      await this.audit.record(
        {
          action,
          entityType: 'booking',
          entityId: bookingId,
          metadata: { ...payload, score: winner?.score ?? null },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: action,
        aggregateType: 'booking',
        aggregateId: bookingId,
        payload,
      });
    });
  }
}

async function choose(
  tx: DbClient,
  booking: NonNullable<Awaited<ReturnType<typeof lockDispatchBooking>>>,
) {
  const address = bookingAddressFieldsSchema.safeParse(booking.addressSnapshot);
  if (!address.success || booking.scheduledStart.getTime() <= Date.now()) return;
  const { ward, district, city } = address.data;
  const domain = await dispatchDomain(tx, booking.serviceId);
  const profiles = await dispatchCandidates(
    tx,
    domain,
    [ward, district, city].filter(Boolean).join(', '),
  );
  if (!profiles.length) return;
  const ids = profiles.map((p) => p.userId);
  const blocked = await dispatchBlocks(tx, ids);
  const { jobs, drops, preferred } = await dispatchHistory(
    tx,
    ids,
    booking.customerId,
    booking.preferredTechnicianId,
  );
  const totals = await tx.dispatchOffer.groupBy({
    by: ['technicianId', 'status'],
    where: {
      technicianId: { in: ids },
      OR: [
        { status: { in: ['ACCEPTED', 'DECLINED'] } },
        {
          status: 'EXPIRED',
          OR: [{ respondedAt: null }, { respondedAt: { gte: tx.dispatchOffer.fields.expiresAt } }],
        },
      ],
    },
    _count: true,
  });
  const candidates = new Map<string, Candidate>();
  for (const p of profiles) {
    if (!blocked.has(p.userId))
      candidates.set(p.userId, { ...p, load: 0, accepted: 0, offers: 0, drops: 0 });
  }
  for (const job of jobs) {
    if (!job.technicianId) continue;
    const c = candidates.get(job.technicianId);
    if (!c) continue;
    if (job.scheduledStart < booking.scheduledEnd && job.scheduledEnd > booking.scheduledStart)
      candidates.delete(job.technicianId);
    else c.load++;
  }
  for (const row of totals) {
    const c = candidates.get(row.technicianId);
    if (!c) continue;
    c.offers += row._count;
    if (row.status === 'ACCEPTED') c.accepted = row._count;
  }
  for (const row of drops) {
    const c = row.actorId && candidates.get(row.actorId);
    if (c) c.drops = row._count;
  }
  return rank([...candidates.values()], booking, preferred)[0];
}
