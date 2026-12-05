import { technicianJobSchema } from '@homecare/shared';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { toTechnicianJob, TechnicianService, type BookingForJob } from './technician.service';

const booking: BookingForJob = {
  id: '01936b2f-0000-7000-8000-000000000001',
  code: 'HC-2401',
  status: 'ASSIGNED',
  scheduledStart: new Date('2026-12-03T08:00:00.000Z'),
  scheduledEnd: new Date('2026-12-03T09:00:00.000Z'),
  service: { title: 'Vệ sinh máy lạnh' },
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

describe('technician directory', () => {
  it('filters by skill and accent-insensitive service area and returns only public fields', async () => {
    const profile = {
      userId: '01936b2f-0000-7000-8000-000000000001',
      skills: ['CLEANING'] as const,
      serviceAreas: ['Quận 4'],
      experienceYears: 3,
      rating: 4.8,
      completedJobs: 82,
      user: { fullName: 'Kỹ thuật viên mẫu' },
    };
    const findMany = jest.fn().mockResolvedValue([profile]);
    const prisma = { technicianProfile: { findMany } } as unknown as PrismaService;
    const service = new TechnicianService(prisma);

    const [technician] = await service.listPublicTechnicians({
      skill: 'CLEANING',
      area: '12 Nguyễn Văn Linh, QUAN 4',
      limit: 25,
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          dispatchSuspended: false,
          skills: { has: 'CLEANING' },
          user: { is: { status: 'ACTIVE' } },
        },
      }),
    );
    expect(technician).toMatchObject({
      id: profile.userId,
      name: 'Kỹ thuật viên mẫu',
      domains: ['CLEANING'],
      serviceAreas: ['Quận 4'],
      jobs: 82,
    });
    expect(JSON.stringify(technician)).not.toMatch(/phone|email/i);
  });
});
