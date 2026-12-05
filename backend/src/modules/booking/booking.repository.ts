import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { BookingStatus } from '../../generated/prisma/enums';

const assignedStatuses: BookingStatus[] = [
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'WORK_DONE',
];

/** Booking-owned reads used to calculate capacity. */
@Injectable()
export class BookingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findOverlappingTechnicianIds(
    technicianIds: string[],
    start: Date,
    end: Date,
  ): Promise<string[]> {
    if (!technicianIds.length) return [];
    const bookings = await this.prisma.booking.findMany({
      where: {
        technicianId: { in: technicianIds },
        status: { in: assignedStatuses },
        scheduledStart: { lt: end },
        scheduledEnd: { gt: start },
      },
      select: { technicianId: true },
      distinct: ['technicianId'],
    });
    return bookings.flatMap(({ technicianId }) => (technicianId ? [technicianId] : []));
  }
}
