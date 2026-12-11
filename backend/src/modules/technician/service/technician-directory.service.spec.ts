import type { TechnicianRepository } from '../repository/technician.repository';
import { TechnicianDirectoryService } from './technician-directory.service';

describe('TechnicianDirectoryService', () => {
  it('matches skill and accent-insensitive service area and returns only public fields', async () => {
    const profile = {
      userId: '01936b2f-0000-7000-8000-000000000001',
      skills: ['CLEANING'] as const,
      serviceAreas: ['Quận 4'],
      experienceYears: 3,
      rating: 4.8,
      completedJobs: 82,
      user: { fullName: 'Kỹ thuật viên mẫu' },
    };
    const findActiveBySkill = jest.fn().mockResolvedValue([profile]);
    const repository = { findActiveBySkill } as unknown as TechnicianRepository;
    const service = new TechnicianDirectoryService(repository);

    const [technician] = await service.listPublicTechnicians({
      skill: 'CLEANING',
      area: '12 Nguyễn Văn Linh, QUAN 4',
      limit: 25,
    });

    expect(findActiveBySkill).toHaveBeenCalledWith('CLEANING');
    expect(technician).toMatchObject({
      id: profile.userId,
      name: 'Kỹ thuật viên mẫu',
      domains: ['CLEANING'],
      serviceAreas: ['Quận 4'],
      jobs: 82,
    });
    expect(JSON.stringify(technician)).not.toMatch(/phone|email/i);
  });

  it('matches an unaccented đ query to an accented service area', async () => {
    const profile = {
      userId: '01936b2f-0000-7000-8000-000000000003',
      skills: ['CLEANING'] as const,
      serviceAreas: ['Thủ Đức'],
      experienceYears: 3,
      rating: 4.8,
      completedJobs: 82,
      user: { fullName: 'Kỹ thuật viên Thủ Đức' },
    };
    const repository = {
      findActiveBySkill: jest.fn().mockResolvedValue([profile]),
    } as unknown as TechnicianRepository;
    const service = new TechnicianDirectoryService(repository);

    const technicians = await service.listPublicTechnicians({ area: 'Thu Duc', limit: 25 });

    expect(technicians).toHaveLength(1);
    expect(technicians[0].serviceAreas).toEqual(['Thủ Đức']);
  });
});
