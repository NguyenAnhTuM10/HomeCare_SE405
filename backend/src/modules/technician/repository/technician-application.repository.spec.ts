/** Kiểm câu ghi đơn chờ và điều kiện tranh chấp của spec đơn KTV §2. */
import { TechnicianApplicationRepository } from './technician-application.repository';

it('skips duplicate pending identifiers on insert', async () => {
  const createMany = jest.fn();
  const repo = new TechnicianApplicationRepository({
    technicianApplication: { createMany },
  } as never);
  const input = {
    fullName: 'Thợ A',
    email: 'tho@example.com',
    phone: '0912345678',
    skills: ['REPAIR' as const],
    serviceAreas: ['Quận 7'],
    experienceYears: 1,
  };
  await repo.submit(input);
  expect(createMany).toHaveBeenCalledWith({ data: input, skipDuplicates: true });
});

it.each(['APPROVED', 'REJECTED'] as const)(
  'only decides a pending application (%s)',
  async (status) => {
    const repo = new TechnicianApplicationRepository({} as never);
    const updateMany = jest.fn();
    const data = { status, decidedBy: 'admin-1', decidedAt: new Date(), rejectReason: null };
    await repo.decide('app-1', data, { technicianApplication: { updateMany } } as never);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'app-1', status: 'PENDING' }, data });
  },
);
