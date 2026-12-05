import { HttpStatus, Injectable } from '@nestjs/common';
import type { TechnicianAvailability, TechnicianAvailabilityQuery } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { BookingQueryClient } from '../client/booking-query.client';
import { CatalogService } from '../../catalog';
import { TechnicianDirectoryService } from './technician-directory.service';

const MINIMUM_LEAD_TIME_MS = 2 * 60 * 60 * 1000;
const MAXIMUM_LEAD_TIME_MS = 30 * 24 * 60 * 60 * 1000;

@Injectable()
export class TechnicianAvailabilityService {
  constructor(
    private readonly catalog: CatalogService,
    private readonly bookings: BookingQueryClient,
    private readonly technicians: TechnicianDirectoryService,
  ) {}

  async getAvailability(
    query: TechnicianAvailabilityQuery,
    now = new Date(),
  ): Promise<TechnicianAvailability> {
    const scheduledStart = new Date(query.scheduledStart);
    const leadTime = scheduledStart.getTime() - now.getTime();
    if (leadTime < MINIMUM_LEAD_TIME_MS || leadTime > MAXIMUM_LEAD_TIME_MS) {
      throw new AppException(
        'BOOKING_TIME_INVALID',
        'Vui lòng chọn lịch trước ít nhất 2 giờ và trong vòng 30 ngày',
        HttpStatus.BAD_REQUEST,
      );
    }

    const service = await this.catalog.getService(query.serviceId);
    const scheduledEnd = new Date(scheduledStart.getTime() + service.durationMin * 60_000);
    const eligible = await this.technicians.findEligibleTechnicians(service.domain, query.area);
    const eligibleIds = eligible.map(({ id }) => id);
    const busyIds = new Set(
      await this.bookings.findTechnicianIdsWithOverlappingBookings(
        eligibleIds,
        scheduledStart,
        scheduledEnd,
      ),
    );

    return {
      serviceId: query.serviceId,
      area: query.area,
      time: scheduledStart.toISOString(),
      scheduledStart: scheduledStart.toISOString(),
      scheduledEnd: scheduledEnd.toISOString(),
      eligibleTechnicianIds: eligibleIds,
      bookedTechnicians: eligible.filter(({ id }) => busyIds.has(id)).map(({ name }) => name),
      capacity: eligibleIds.filter((id) => !busyIds.has(id)).length,
      available: eligibleIds.some((id) => !busyIds.has(id)),
    };
  }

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
