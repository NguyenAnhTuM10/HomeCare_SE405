import { technicianJobSchema } from '@homecare/shared';
import { TechnicianService, toTechnicianJob, type BookingForJob } from './technician.service';

const booking: BookingForJob = {
  id: '01936b2f-0000-7000-8000-000000000001',
  code: 'HC-2401',
  status: 'ASSIGNED',
  parentBookingId: null,
  total: 1000,
  scheduledStart: new Date('2026-12-03T08:00:00.000Z'),
  scheduledEnd: new Date('2026-12-03T09:00:00.000Z'),
  // Spec resale §9: fixture giữ nhóm dịch vụ như dữ liệu thật từ booking.
  service: { title: 'Vệ sinh máy lạnh', domain: 'CLEANING' },
  customer: { fullName: 'Nguyễn An' },
  addressSnapshot: {
    label: 'Nhà',
    line1: '12 Đường A',
    ward: 'Phường 1',
    district: 'Quận 1',
    city: 'TP.HCM',
    phone: '0900000000',
    email: 'customer@example.com',
  },
};

describe('technician job privacy', () => {
  it('offers only ward/district and never includes customer contact information', () => {
    const job = toTechnicianJob(booking, { mode: 'OFFER', offerExpiresAt: new Date() });
    expect(job.customer).toEqual({
      fullName: null,
      ward: 'Phường 1',
      district: 'Quận 1',
      address: null,
    });
    expect(job).not.toHaveProperty('phone');
    expect(JSON.stringify(job)).not.toContain('0900000000');
    expect(JSON.stringify(job)).not.toContain('customer@example.com');
  });

  it('returns whitelisted full address after assignment without contact fields', () => {
    const job = toTechnicianJob(booking, { mode: 'ASSIGNED', completedAt: null });
    expect(job.customer.fullName).toBe('Nguyễn An');
    expect(job.customer.address).toEqual({
      label: 'Nhà',
      line1: '12 Đường A',
      ward: 'Phường 1',
      district: 'Quận 1',
      city: 'TP.HCM',
    });
    expect(JSON.stringify(job)).not.toContain('0900000000');
    expect(JSON.stringify(job)).not.toContain('customer@example.com');
    expect(technicianJobSchema.parse(job)).toEqual(job);
    expect(() =>
      technicianJobSchema.parse({
        ...job,
        customer: { ...job.customer, address: { phone: '0900000000' } },
      }),
    ).toThrow();
  });

  it.each(['ARRIVED', 'WORK_DONE'])('keeps customer details while assigned in %s', (status) => {
    const job = toTechnicianJob({ ...booking, status }, { mode: 'ASSIGNED', completedAt: null });
    expect(job.status).toBe(status);
    expect(job.customer.fullName).toBe('Nguyễn An');
    expect(job.customer.address).not.toBeNull();
  });

  it('hides name and street address after 24 hours from completion', () => {
    const completed = { ...booking, status: 'COMPLETED' };
    const job = toTechnicianJob(completed, {
      mode: 'ASSIGNED',
      completedAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    expect(job.customer.fullName).toBeNull();
    expect(job.customer.address).toBeNull();
    expect(job.customer.ward).toBe('Phường 1');
    expect(job.customer.district).toBe('Quận 1');
  });
});

describe('technician job detail', () => {
  // HC-118: hợp đồng đánh dấu ca làm lại ngay từ offer và sau khi nhận việc.
  const parentId = '01936b2f-0000-7000-8000-000000000002';
  it.each([
    { parentBookingId: null, total: 0, expected: false },
    { parentBookingId: parentId, total: 0, expected: true },
    { parentBookingId: parentId, total: 1000, expected: false },
  ])(
    'maps warrantyRedo from parentBookingId $parentBookingId and total $total',
    ({ parentBookingId, total, expected }) => {
      const row = { ...booking, parentBookingId, total };
      const offer = toTechnicianJob(row, { mode: 'OFFER', offerExpiresAt: new Date() });
      const assigned = toTechnicianJob(row, { mode: 'ASSIGNED', completedAt: null });
      expect(technicianJobSchema.parse(offer).warrantyRedo).toBe(expected);
      expect(technicianJobSchema.parse(assigned).warrantyRedo).toBe(expected);
    },
  );

  it('scopes booking and offer queries to the caller and refuses invisible jobs', async () => {
    const prisma = {
      technicianProfile: {
        findUnique: jest.fn().mockResolvedValue({ dispatchSuspended: false, isOnline: true }),
      },
    };
    const bookings = {
      technicianJobStatusLabels: jest.fn().mockResolvedValue([{ status: 'ASSIGNED' }]),
      technicianJobs: jest.fn().mockResolvedValue({ bookings: [], offers: [] }),
    };
    const service = new TechnicianService(
      prisma as unknown as ConstructorParameters<typeof TechnicianService>[0],
      bookings as unknown as ConstructorParameters<typeof TechnicianService>[1],
      { technicianContact: jest.fn() } as unknown as ConstructorParameters<
        typeof TechnicianService
      >[2],
    );
    await service.onModuleInit();

    await expect(service.job('other-technician', 'booking')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NOT_FOUND' }),
    });
    expect(bookings.technicianJobs).toHaveBeenCalledWith(
      'other-technician',
      { limit: 1 },
      ['ASSIGNED'],
      true,
      'booking',
    );
  });
});

// Spec resale §9: lời mời và việc đã nhận đều phải trả nhóm dịch vụ thật để app mở đúng phiếu.
it('maps the service domain on offers and assigned jobs', () => {
  const row = {
    ...booking,
    service: { title: 'Kiểm định máy giặt', domain: 'INSPECTION' as const },
  };
  const offer = toTechnicianJob(row, { mode: 'OFFER', offerExpiresAt: new Date() });
  const assigned = toTechnicianJob(row, { mode: 'ASSIGNED', completedAt: null });
  expect(technicianJobSchema.parse(offer)).toMatchObject({ serviceDomain: 'INSPECTION' });
  expect(technicianJobSchema.parse(assigned)).toMatchObject({ serviceDomain: 'INSPECTION' });
});
