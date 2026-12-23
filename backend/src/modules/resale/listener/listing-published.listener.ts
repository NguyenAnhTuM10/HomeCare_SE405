/**
 * Layer listener: hẹn job hết hạn sau khi Outbox giao sự kiện đăng tin theo spec §10.
 * Chỉ worker nạp listener; cùng phiếu dùng cùng id job khi hiện lại hoặc giao lặp.
 * Spring: gần với @TransactionalEventListener(AFTER_COMMIT). Đường đi: outbox → đây → hàng đợi →
 * ReportExpiryProcessor.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { REPORT_EXPIRY } from '../processor/report-expiry.job';

const publication = z.object({
  listingId: z.uuid(),
  inspectionId: z.uuid().optional(),
  expiresAt: z.iso.datetime().optional(),
});

@Injectable()
export class ListingPublishedListener {
  constructor(@InjectQueue(REPORT_EXPIRY.queueName) private readonly queue: Queue) {}

  @OnEvent('resale.listing_published', { suppressErrors: false })
  async scheduleExpiry(payload: unknown): Promise<void> {
    const { listingId, inspectionId, expiresAt } = publication.parse(payload);
    // §10: sự kiện trước migration không mang thông tin hẹn phiếu.
    if (!inspectionId || !expiresAt) return;
    const timestamp = Date.now();
    await enqueue(
      this.queue,
      REPORT_EXPIRY,
      { listingId, inspectionId },
      {
        jobId: jobIdOf(REPORT_EXPIRY.name, inspectionId),
        timestamp,
        delay: Math.max(0, Date.parse(expiresAt) - timestamp),
      },
    );
  }
}
