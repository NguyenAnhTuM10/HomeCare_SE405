import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { technicianDispatchSuspensionEventSchema } from '@homecare/shared';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { PrismaService } from '../../common/prisma/prisma.service';

/** Local projection of HC-107 ledger events. It never changes identity User.status. */
@Injectable()
export class TechnicianDispatchEventsHandler {
  private readonly logger = new Logger(TechnicianDispatchEventsHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  @OnEvent('technician.dispatch_suspended', { promisify: true })
  suspend(payload: unknown): Promise<void> {
    return this.apply(payload, true);
  }

  @OnEvent('technician.dispatch_resumed', { promisify: true })
  resume(payload: unknown): Promise<void> {
    return this.apply(payload, false);
  }

  private async apply(payload: unknown, suspended: boolean): Promise<void> {
    const compatiblePayload = isRecord(payload)
      ? {
          technicianId: payload.technicianId,
          version: payload.version,
          reason: payload.reason,
        }
      : payload;
    const parsed = technicianDispatchSuspensionEventSchema.safeParse(compatiblePayload);
    if (!parsed.success) {
      this.logger.warn(
        `Invalid technician dispatch event; keeping it retryable: ${parsed.error.message}`,
      );
      // Keep the outbox item retryable so the relay can park it and alert after its retry budget.
      throw new Error('Invalid technician dispatch event payload');
    }
    const event = parsed.data;
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.technicianProfile.updateMany({
        where: { userId: event.technicianId, dispatchVersion: { lt: event.version } },
        data: { dispatchSuspended: suspended, dispatchVersion: event.version },
      });
      // A stale or duplicate at-least-once event is already applied (or superseded).
      if (!updated.count) {
        const exists = await tx.technicianProfile.findUnique({
          where: { userId: event.technicianId },
          select: { userId: true },
        });
        // Throwing leaves the source outbox event unpublished so it can retry after profile creation.
        if (!exists) throw new Error('Technician profile is not ready for dispatch ledger event');
        return;
      }
      await tx.technicianDispatchHistory.create({
        data: {
          technicianId: event.technicianId,
          version: event.version,
          suspended,
          reason: event.reason ?? null,
        },
      });
      await this.audit.record(
        {
          action: suspended ? 'technician.dispatch_suspended' : 'technician.dispatch_resumed',
          entityType: 'technician_profile',
          entityId: event.technicianId,
          metadata: {
            reason: event.reason ?? null,
            source: 'dispatch_ledger',
            version: event.version,
          },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'technician.dispatch_availability_changed',
        aggregateType: 'technician_profile',
        aggregateId: event.technicianId,
        payload: {
          technicianId: event.technicianId,
          dispatchSuspended: suspended,
          version: event.version,
        },
      });
    });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
