import { HttpStatus, Injectable } from '@nestjs/common';
import type { TechnicianAvailability, TechnicianAvailabilityQuery } from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';
import { CatalogService } from '../catalog';
import { TechnicianService } from '../technician';
import { BookingRepository } from './booking.repository';

const MINIMUM_LEAD_TIME_MS = 2 * 60 * 60 * 1000;
const MAXIMUM_LEAD_TIME_MS = 30 * 24 * 60 * 60 * 1000;

@Injectable()
export class BookingAvailabilityService {
  constructor(
    private readonly catalog: CatalogService,
    private readonly technicians: TechnicianService,
    private readonly bookings: BookingRepository,
  ) {}

  async getAvailability(
    query: TechnicianAvailabilityQuery,
    now = new Date(),
  ): Promise<TechnicianAvailability> {
    const scheduledStart = new Date(query.scheduledStart);
    const leadTime = scheduledStart.getTime() - now.getTime();
    if (leadTime < MINIMUM_LEAD_TIME_MS || leadTime > MAXIMUM_LEAD_TIME_MS) {
      throw new AppException(
        'BOOKING_SLOT_WINDOW_INVALID',
        'Vui lòng chọn lịch trước ít nhất 2 giờ và trong vòng 30 ngày',
        HttpStatus.BAD_REQUEST,
      );
    }

    const service = await this.catalog.getService(query.serviceId);
    const scheduledEnd = new Date(scheduledStart.getTime() + service.durationMin * 60_000);
    const eligible = await this.technicians.findEligibleTechnicians(service.domain, query.area);
    const eligibleIds = eligible.map(({ id }) => id);
    const busyIds = new Set(
      await this.bookings.findOverlappingTechnicianIds(eligibleIds, scheduledStart, scheduledEnd),
    );
    const bookedTechnicians = eligible
      .filter((technician) => busyIds.has(technician.id))
      .map(({ name }) => name);
    const capacity = eligibleIds.filter((id) => !busyIds.has(id)).length;

    return {
      serviceId: query.serviceId,
      area: query.area,
      time: scheduledStart.toISOString(),
      scheduledStart: scheduledStart.toISOString(),
      scheduledEnd: scheduledEnd.toISOString(),
      eligibleTechnicianIds: eligibleIds,
      bookedTechnicians,
      capacity,
      available: capacity > 0,
    };
  }

  /** Booking creation must call this before accepting a slot, not trust a prior client check. */
  async assertCapacity(
    query: TechnicianAvailabilityQuery,
    now = new Date(),
  ): Promise<TechnicianAvailability> {
    const availability = await this.getAvailability(query, now);
    if (!availability.available) {
      throw AppException.conflict(
        'TECHNICIAN_AVAILABILITY_NONE',
        'Không còn kỹ thuật viên phù hợp trong khung giờ này',
      );
    }
    return availability;
  }
}
