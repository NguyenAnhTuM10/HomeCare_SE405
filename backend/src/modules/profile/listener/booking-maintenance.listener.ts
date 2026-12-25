/**
 * Layer listener: lịch chuyển COMPLETED thì ghi bảo trì cho thiết bị gắn với lịch (đợt 1, B4b).
 * Worker nạp qua ProfileWorkerModule; lỗi được relay giao lại.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { bookingStatusChangedSchema } from '@homecare/shared';
import { ProfileService } from '../service/profile.service';

@Injectable()
export class BookingMaintenanceListener {
  constructor(private readonly profile: ProfileService) {}

  @OnEvent('booking.status_changed', { suppressErrors: false })
  async onBookingStatus(payload: unknown): Promise<void> {
    const { bookingId, customerId, to } = bookingStatusChangedSchema.parse(payload);
    if (to === 'COMPLETED') await this.profile.recordBookingMaintenance(bookingId, customerId);
  }
}
