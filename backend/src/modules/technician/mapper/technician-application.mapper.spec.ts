/** Kiểm quy tắc thuần khi chiếu đơn ra API admin theo spec §3. */
import { toApplication } from './technician-application.mapper';

it('keeps what the applicant wrote and leaves internal columns out', () => {
  const view = toApplication({
    id: 'app-1',
    fullName: 'Thợ Kiểm Thử',
    email: 'tho@example.com',
    phone: '0912345678',
    skills: ['REPAIR'],
    serviceAreas: ['Quận 7'],
    experienceYears: 3,
    certificates: null,
    introduction: 'Sửa chữa · 0912 345 678',
    status: 'PENDING',
    rejectReason: null,
    decidedBy: null,
    decidedAt: null,
    technicianId: null,
    technicianCode: null,
    createdAt: new Date('2026-12-24T00:00:00Z'),
  });
  expect(view).toMatchObject({
    email: 'tho@example.com',
    phone: '0912345678',
    introduction: 'Sửa chữa · 0912 345 678',
    createdAt: '2026-12-24T00:00:00.000Z',
  });
  expect(view).not.toHaveProperty('decidedBy');
  expect(view).not.toHaveProperty('technicianId');
});
