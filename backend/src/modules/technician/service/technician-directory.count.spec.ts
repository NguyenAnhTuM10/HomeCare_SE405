import { TechnicianDirectoryService } from './technician-directory.service';

// HC-43/HC-48: câu "Có N kỹ thuật viên, có thể đến sớm" chỉ đếm thợ thật sự nhận được việc.
it('counts only online technicians of the area, once per skill', async () => {
  const profile = (skills: string[], isOnline: boolean, area = 'Quận 7') => ({
    skills,
    isOnline,
    serviceAreas: [area],
  });
  // Repository đã loại tài khoản khóa và thợ tạm ngưng vì nợ.
  const findActiveBySkill = jest
    .fn()
    .mockResolvedValue([
      profile(['CLEANING', 'REPAIR'], true),
      profile(['CLEANING'], true),
      profile(['CLEANING'], false),
      profile(['REPAIR'], true, 'Quận 1'),
    ]);
  const service = new TechnicianDirectoryService({ findActiveBySkill } as never);
  await expect(service.countAvailableByDomain('Quận 7')).resolves.toEqual({
    CLEANING: 2,
    REPAIR: 1,
  });
});
