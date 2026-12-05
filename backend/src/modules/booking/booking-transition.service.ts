import type { Booking } from '../../generated/prisma/client';
import { Injectable } from '@nestjs/common';
import { bookingStatusChangedSchema, type BookingStatus } from '@homecare/shared';
import { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { AppException } from '../../common/http/app.exception';
import { OutboxService } from '../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../common/prisma/prisma.service';
import { assertTransition, type TransitionActor, type TransitionContext } from './booking.state';

@Injectable()
export class BookingTransitionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  transition(
    bookingId: string,
    to: BookingStatus,
    actor: TransitionActor,
    ctx: TransitionContext,
    tx?: DbClient,
  ): Promise<Booking> {
    const transition = tx
      ? this.apply(tx, bookingId, to, actor, ctx)
      : this.prisma.$transaction((client) => this.apply(client, bookingId, to, actor, ctx));
    return transition.catch((error: unknown) => {
      if (
        isTechnicianOverlapViolation(error) ||
        (to === 'ASSIGNED' && ctx.technicianId !== undefined && isConcurrentWriteConflict(error))
      ) {
        throw AppException.conflict(
          'BOOKING_TECHNICIAN_UNAVAILABLE',
          'Kỹ thuật viên đã có lịch trong khung giờ này',
        );
      }
      throw error;
    });
  }

  private async apply(
    tx: DbClient,
    bookingId: string,
    to: BookingStatus,
    actor: TransitionActor,
    ctx: TransitionContext,
  ): Promise<Booking> {
    const booking = await tx.booking.findUnique({ where: { id: bookingId } });
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    if (ctx.expectedVersion !== undefined && ctx.expectedVersion !== booking.version)
      throw this.versionConflict();
    assertTransition(booking, to, actor, ctx);

    const technicianId =
      to === 'ASSIGNED'
        ? ctx.technicianId!
        : to === 'PENDING_DISPATCH'
          ? null
          : booking.technicianId;
    const result = await tx.booking.updateMany({
      where: { id: bookingId, version: booking.version },
      data: {
        status: to,
        version: { increment: 1 },
        technicianId,
        ...(to === 'COMPLETED' ? { paymentStatus: 'PAID' as const } : {}),
        ...(to === 'CANCELLED'
          ? { cancelReasonCode: ctx.cancelReasonCode, cancelReason: ctx.reason?.trim() }
          : {}),
      },
    });
    if (result.count !== 1) throw this.versionConflict();

    const payload = bookingStatusChangedSchema.parse({
      bookingId,
      from: booking.status,
      to,
      actorId: actor.id ?? null,
      actorRole: actor.kind,
      version: booking.version + 1,
      technicianId,
      customerId: booking.customerId,
      ...(to === 'CANCELLED' ? { reasonCode: ctx.cancelReasonCode } : {}),
    });
    const metadata = {
      ...payload,
      ...(to === 'ARRIVED' ? { manualArrival: actor.kind === 'TECHNICIAN' } : {}),
    };

    await tx.bookingStatusHistory.create({
      data: {
        bookingId,
        from: booking.status,
        to,
        actorId: actor.id ?? null,
        actorRole: actor.kind,
        reason: ctx.reason?.trim() ?? ctx.cancelReasonCode,
        metadata,
      },
    });

    await this.audit.record(
      {
        action: 'booking.status_changed',
        entityType: 'booking',
        entityId: bookingId,
        actorId: actor.id ?? null,
        actorRole: actor.kind === 'SYSTEM' ? null : actor.kind,
        metadata,
      },
      tx,
    );

    await this.outbox.enqueue(tx, {
      type: 'booking.status_changed',
      aggregateType: 'booking',
      aggregateId: bookingId,
      payload,
    });

    return tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
  }
  private versionConflict() {
    return AppException.conflict(
      'BOOKING_VERSION_CONFLICT',
      'Lịch đặt đã thay đổi, vui lòng tải lại',
    );
  }
}

function isTechnicianOverlapViolation(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2004') {
    return false;
  }
  return JSON.stringify(error.meta ?? {}).includes('bookings_technician_time_no_overlap');
}

function isConcurrentWriteConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2039';
}
