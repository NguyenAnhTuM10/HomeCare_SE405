import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import type { z } from 'zod';
import {
  bookingStatusChangedSchema,
  dispatchDecisionSchema,
  dispatchOfferCreatedSchema,
  dispatchJobSchema,
} from '@homecare/shared';
import { InjectQueue, defineJob, enqueue, jobIdOf, IdempotentProcessor } from '../../infra/queue';
import { AppConfig } from '../../common/config/app-config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppException } from '../../common/http/app.exception';
import { BookingTransitionService, lockDispatchBooking } from '../booking';
import { cutoffAt } from './policy';
import { DispatchHandler } from './dispatch.handler';

export const DISPATCH_QUEUE = 'dispatch';
const job = defineJob({
  queueName: DISPATCH_QUEUE,
  name: 'dispatch.run',
  schema: dispatchJobSchema,
});
type Data = z.output<typeof dispatchJobSchema>;

@Injectable()
export class DispatchProcessor extends IdempotentProcessor<typeof dispatchJobSchema> {
  readonly queueName = DISPATCH_QUEUE;
  readonly schema = dispatchJobSchema;
  constructor(
    @InjectQueue(DISPATCH_QUEUE) private readonly queue: Queue,
    private readonly handler: DispatchHandler,
    private readonly prisma: PrismaService,
    private readonly transitions: BookingTransitionService,
    private readonly config: AppConfig,
  ) {
    super();
  }

  @OnEvent('booking.status_changed', { suppressErrors: false })
  async dropped(payload: unknown) {
    const { from, to, actorId, actorRole, bookingId, version } =
      bookingStatusChangedSchema.parse(payload);
    if (from === 'ASSIGNED' && to === 'PENDING_DISPATCH' && actorRole === 'TECHNICIAN' && actorId)
      await enqueue(
        this.queue,
        job,
        { kind: 'redispatch', bookingId, version, droppedBy: actorId },
        { jobId: jobIdOf('redispatch', bookingId, version), priority: 1 },
      );
  }

  @OnEvent('dispatch.offer_created', { suppressErrors: false })
  async offered(payload: unknown) {
    const offer = dispatchOfferCreatedSchema.parse(payload);
    await enqueue(
      this.queue,
      job,
      { kind: 'expire', ...offer },
      {
        jobId: jobIdOf('expire', offer.offerId),
        delay: Math.max(0, Date.parse(offer.expiresAt) - Date.now()),
        priority: 5,
      },
    );
    await this.manual({ bookingId: offer.bookingId, version: offer.version });
  }

  @OnEvent('dispatch.manual_required', { suppressErrors: false })
  async manual(payload: unknown) {
    const { bookingId, version } = dispatchDecisionSchema.parse(payload);
    const booking = await this.prisma.$transaction((tx) =>
      lockDispatchBooking(tx, bookingId, version),
    );
    if (!booking) return;
    const deadline = cutoffAt(booking.scheduledStart, this.config.get('DEMO_TOOLS'));
    await enqueue(
      this.queue,
      job,
      { kind: 'cutoff', bookingId, version },
      {
        jobId: jobIdOf('cutoff', bookingId, version),
        delay: Math.max(0, deadline - Date.now()),
        priority: 2,
      },
    );
  }

  protected async handle(data: Data) {
    const { bookingId, version } = data;
    if (data.kind === 'redispatch')
      return this.handler.dispatch(bookingId, version, data.droppedBy);
    if (data.kind === 'expire') return this.handler.finish(bookingId, data);
    await this.prisma.$transaction(async (tx) => {
      const booking = await lockDispatchBooking(tx, bookingId, version);
      if (!booking) return;
      if (Date.now() < cutoffAt(booking.scheduledStart, this.config.get('DEMO_TOOLS')))
        throw AppException.conflict('BOOKING_VERSION_CONFLICT', 'Chưa tới hạn hủy');
      await this.transitions.transition(
        bookingId,
        'CANCELLED',
        { kind: 'SYSTEM' },
        { expectedVersion: version, cancelReasonCode: 'NO_TECHNICIAN' },
        tx,
      );
    });
  }
}
