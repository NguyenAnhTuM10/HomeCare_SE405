import type { AdminDispatch } from '@homecare/shared';
import { BookingTransitionService } from '../booking';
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
import { AppConfig } from '../../common/config/app-config';
import { PrismaService, type DbClient } from '../../common/prisma/prisma.service';
import {
  dispatchQueue,
  dispatchDropHistory,
  dispatchHistory,
  lockDispatchBooking,
} from '../booking';
import { dispatchDomain } from '../catalog';
import { dispatchBlocks } from '../payments';
import { rank, type Candidate } from '../recommendation';
import { lockDispatchProfile, dispatchCandidates } from '../technician';

import { cutoffAt, expiresAt } from './policy';
const OFFER = 'dispatch.offer_created';
const MANUAL = 'dispatch.manual_required';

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
    private readonly transitions: BookingTransitionService,
    private readonly config: AppConfig,
  ) {}

  private get demo() {
    return this.config.get('DEMO_TOOLS');
  }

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

  async dispatch(bookingId: string, version: number, droppedBy?: string) {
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
      await this.issue(tx, bookingId, booking, droppedBy);
    });
  }

  async finish(
    bookingId: string,
    input:
      | { kind: 'decline'; technicianId: string; offerExpiresAt: string }
      | { kind: 'expire'; offerId: string; version: number },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const booking = await lockDispatchBooking(
        tx,
        bookingId,
        input.kind === 'expire' ? input.version : undefined,
      );
      const now = new Date();
      const offer =
        booking &&
        (await tx.dispatchOffer.findFirst({
          where: {
            bookingId,
            status: 'PENDING',
            ...(input.kind === 'expire'
              ? { id: input.offerId }
              : { technicianId: input.technicianId, expiresAt: new Date(input.offerExpiresAt) }),
          },
        }));
      if (!booking || !offer || (input.kind === 'decline' && offer.expiresAt <= now)) {
        if (input.kind === 'expire') return;
        throw AppException.conflict('BOOKING_INVALID_TRANSITION', 'Lời mời không còn khả dụng');
      }
      if (input.kind === 'expire' && offer.expiresAt > now)
        throw AppException.conflict('BOOKING_VERSION_CONFLICT', 'Chưa tới hạn xử lý');
      const declined = input.kind === 'decline';
      await tx.dispatchOffer.update({
        where: { id: offer.id },
        data: { status: declined ? 'DECLINED' : 'EXPIRED', respondedAt: now },
      });
      const action = declined ? 'dispatch.offer_declined' : 'dispatch.offer_expired';
      const payload = {
        bookingId,
        version: booking.version,
        offerId: offer.id,
        technicianId: offer.technicianId,
        expiresAt: offer.expiresAt.toISOString(),
      };
      await this.audit.record(
        {
          action,
          entityType: 'booking',
          entityId: bookingId,
          metadata: payload,
          ...(declined ? { actorId: offer.technicianId, actorRole: 'TECHNICIAN' as const } : {}),
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: action,
        aggregateType: 'booking',
        aggregateId: bookingId,
        payload,
      });
      if (!(await tx.dispatchOffer.count({ where: { bookingId, status: 'PENDING' } })))
        await this.issue(tx, bookingId, booking);
    });
  }

  queue() {
    return dispatchQueue(this.prisma);
  }
  candidates(id: string) {
    return this.prisma.$transaction(async (tx) => {
      const booking = await lockDispatchBooking(tx, id);
      if (!booking) throw AppException.conflict('BOOKING_VERSION_CONFLICT', 'Đơn đã thay đổi');
      return choose(tx, booking, new Set(), this.demo);
    });
  }
  assign(bookingId: string, actorId: string, input: AdminDispatch) {
    return this.prisma.$transaction(async (tx) => {
      // Same lock order as technician acceptance, including concurrent suspension.
      await lockDispatchProfile(tx, input.technicianId);
      const booking = await lockDispatchBooking(tx, bookingId, input.version);
      const pending = await tx.dispatchOffer.findMany({ where: { bookingId, status: 'PENDING' } });
      if (!booking || pending.length > 1 || (pending[0]?.id ?? null) !== input.offerId)
        throw AppException.conflict('BOOKING_VERSION_CONFLICT', 'Đơn hoặc lời mời đã thay đổi');
      const winner = (await choose(tx, booking, new Set(), this.demo)).find(
        (c) => c.id === input.technicianId,
      );
      const now = new Date();
      if (!winner || cutoffAt(booking.scheduledStart, this.demo) <= now.getTime())
        throw AppException.conflict(
          'BOOKING_GUARD_FAILED',
          'Đã hết hạn hoặc kỹ thuật viên không còn phù hợp',
        );
      if (pending[0]) {
        if (
          input.mode === 'offer' &&
          pending[0].technicianId === winner.id &&
          pending[0].expiresAt > now
        )
          throw AppException.conflict(
            'BOOKING_GUARD_FAILED',
            'Đã gửi lời mời cho kỹ thuật viên này',
          );
        await tx.dispatchOffer.update({
          where: { id: pending[0].id },
          data: { status: 'EXPIRED', respondedAt: now },
        });
      }
      if (input.mode === 'force') {
        await this.transitions.transition(
          bookingId,
          'ASSIGNED',
          { kind: 'ADMIN', id: actorId },
          {
            expectedVersion: input.version,
            technicianId: winner.id,
            dispatchSuspended: false,
            reason: input.reason,
          },
          tx,
        );
        return;
      }
      await this.publish(tx, bookingId, booking, winner, actorId, input.offerId);
    });
  }
  private async issue(
    tx: DbClient,
    bookingId: string,
    booking: NonNullable<Awaited<ReturnType<typeof lockDispatchBooking>>>,
    droppedBy?: string,
  ) {
    const version = booking.version;
    const history = await tx.auditLog.findMany({
      where: {
        entityType: 'booking',
        entityId: bookingId,
        action: { in: ['dispatch.offer_expired', 'dispatch.offer_declined'] },
        metadata: { path: ['version'], equals: version },
      },
      select: { metadata: true },
    });
    const excluded = new Set(
      history.map((row) => dispatchOfferCreatedSchema.parse(row.metadata).technicianId),
    );
    const drops = await dispatchDropHistory(tx, bookingId);
    for (const drop of drops) if (drop.actorId) excluded.add(drop.actorId);
    if (droppedBy) excluded.add(droppedBy);

    const [winner] = await choose(tx, booking, excluded, this.demo);
    await this.publish(tx, bookingId, booking, winner);
  }
  private async publish(
    tx: DbClient,
    bookingId: string,
    booking: NonNullable<Awaited<ReturnType<typeof lockDispatchBooking>>>,
    winner?: { id: string; score: number },
    actorId?: string,
    replacedOfferId?: string | null,
  ) {
    const decision = dispatchDecisionSchema.parse({ bookingId, version: booking.version });
    let payload: typeof decision | ReturnType<typeof dispatchOfferCreatedSchema.parse> = decision;
    if (winner) {
      const offer = await tx.dispatchOffer.create({
        data: {
          bookingId,
          technicianId: winner.id,
          expiresAt: expiresAt(
            booking.scheduledStart,
            booking.statusHistory.length > 0,
            Date.now(),
            this.demo,
          ),
        },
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
        ...(actorId ? { actorId, actorRole: 'ADMIN' as const } : {}),
        metadata: {
          ...payload,
          ...(actorId ? { replacedOfferId: replacedOfferId ?? null } : {}),
          score: winner?.score ?? null,
        },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: action,
      aggregateType: 'booking',
      aggregateId: bookingId,
      payload,
    });
  }
}

async function choose(
  tx: DbClient,
  booking: NonNullable<Awaited<ReturnType<typeof lockDispatchBooking>>>,
  excluded: Set<string>,
  demo: boolean,
) {
  const address = bookingAddressFieldsSchema.safeParse(booking.addressSnapshot);
  if (!address.success || cutoffAt(booking.scheduledStart, demo) <= Date.now()) return [];
  const { ward, district, city } = address.data;
  const domain = await dispatchDomain(tx, booking.serviceId);
  const profiles = await dispatchCandidates(
    tx,
    domain,
    [ward, district, city].filter(Boolean).join(', '),
  );
  if (!profiles.length) return [];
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
    if (!excluded.has(p.userId) && !blocked.has(p.userId))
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
  const names = new Map(profiles.map((p) => [p.userId, p.name]));
  return rank([...candidates.values()], booking, preferred).map((c) => ({
    ...c,
    name: names.get(c.id),
  }));
}
