import type { AppConfig } from '../../../common/config/app-config';
import type { BookingQueryClient } from '../client/booking-query.client';
import type { CatalogService } from '../../catalog';
import type { TechnicianDirectoryService } from './technician-directory.service';
import { TechnicianAvailabilityService } from './technician-availability.service';

const start = new Date('2026-12-10T12:00:00.000Z');
const now = new Date('2026-12-10T08:00:00.000Z');
const query = {
  serviceId: '01936b2f-0000-7000-8000-000000000010',
  area: '12 Nguyễn Văn Linh, Quận 4',
  scheduledStart: start.toISOString(),
};
const technician = (id: string, name: string) => ({
  id,
  name,
  domains: ['CLEANING'] as const,
  specialty: 'Vệ sinh',
  distance: null,
  area: 'Quận 4',
  experience: '3 năm kinh nghiệm',
  jobs: 20,
  skills: ['CLEANING'] as const,
  serviceAreas: ['Quận 4'],
  experienceYears: 3,
  rating: 4.8,
  completedJobs: 20,
});

describe('TechnicianAvailabilityService', () => {
  const makeService = (
    eligible = [
      technician('01936b2f-0000-7000-8000-000000000001', 'Thợ A'),
      technician('01936b2f-0000-7000-8000-000000000002', 'Thợ B'),
    ],
    busyIds = ['01936b2f-0000-7000-8000-000000000002'],
    demo = false,
  ) => {
    const catalog = {
      getService: jest
        .fn()
        .mockResolvedValue({ id: query.serviceId, domain: 'CLEANING', durationMin: 90 }),
    } as unknown as CatalogService;
    const technicians = {
      findEligibleTechnicians: jest.fn().mockResolvedValue(eligible),
    } as unknown as TechnicianDirectoryService;
    const bookings = {
      findTechnicianIdsWithOverlappingBookings: jest.fn().mockResolvedValue(busyIds),
    } as unknown as BookingQueryClient;
    return {
      service: new TechnicianAvailabilityService(catalog, bookings, technicians, {
        get: () => demo,
      } as unknown as AppConfig),
      catalog,
      technicians,
      bookings,
    };
  };

  it('counts only eligible technicians without overlapping assigned work', async () => {
    const { service, bookings, technicians } = makeService();
    const availability = await service.getAvailability(query, now);

    expect(technicians.findEligibleTechnicians).toHaveBeenCalledWith('CLEANING', query.area);
    expect(bookings.findTechnicianIdsWithOverlappingBookings).toHaveBeenCalledWith(
      ['01936b2f-0000-7000-8000-000000000001', '01936b2f-0000-7000-8000-000000000002'],
      start,
      new Date('2026-12-10T13:30:00.000Z'),
    );
    expect(availability).toMatchObject({
      capacity: 1,
      available: true,
    });
    expect(availability).not.toHaveProperty('eligibleTechnicianIds');
    expect(availability).not.toHaveProperty('bookedTechnicians');
    expect(JSON.stringify(availability)).not.toMatch(
      /Thợ A|Thợ B|01936b2f-0000-7000-8000-00000000000[12]/,
    );
  });

  it('rejects when no technician capacity remains', async () => {
    const ids = ['01936b2f-0000-7000-8000-000000000001', '01936b2f-0000-7000-8000-000000000002'];
    const { service } = makeService(undefined, ids);
    await expect(service.assertCapacity(query, now)).rejects.toMatchObject({
      code: 'TECHNICIAN_AVAILABILITY_NONE',
    });
  });

  // Trình bày trên điện thoại: khách bấm "Ngay bây giờ" thì bước xem thợ trống cũng phải cho qua.
  it('accepts a slot right now only while presenting', async () => {
    const rightNow = { ...query, scheduledStart: now.toISOString() };
    const { service } = makeService(undefined, undefined, true);
    expect(await service.getAvailability(rightNow, now)).toMatchObject({ available: true });
    await expect(makeService().service.getAvailability(rightNow, now)).rejects.toMatchObject({
      code: 'BOOKING_TIME_INVALID',
    });
  });

  it.each([
    new Date(now.getTime() + 2 * 60 * 60 * 1000 - 1),
    new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000 + 1),
  ])('rejects a slot outside the two-hour to 30-day window', async (scheduledStart) => {
    const { service, catalog } = makeService();
    await expect(
      service.getAvailability({ ...query, scheduledStart: scheduledStart.toISOString() }, now),
    ).rejects.toMatchObject({ code: 'BOOKING_TIME_INVALID' });
    expect(catalog.getService).not.toHaveBeenCalled();
  });
});
