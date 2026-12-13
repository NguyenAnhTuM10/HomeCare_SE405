import { Injectable } from '@nestjs/common';
import { BookingQueryService } from '../../booking';

@Injectable()
export class BookingQueryClient {
  constructor(private readonly bookings: BookingQueryService) {}

  findTechnicianIdsWithOverlappingBookings(
    technicianIds: string[],
    scheduledStart: Date,
    scheduledEnd: Date,
  ): Promise<string[]> {
    return this.bookings.findTechnicianIdsWithOverlappingBookings(
      technicianIds,
      scheduledStart,
      scheduledEnd,
    );
  }
}
