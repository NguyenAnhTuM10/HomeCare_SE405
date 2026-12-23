// Kiểm thử lớp service booking, nơi khóa lịch trước khi kiểm báo giá đang chờ.
// Spec resale §6.2: báo giá đang chờ chặn báo xong dù đã đủ minh chứng.
import { requiredJobChecklist } from '@homecare/shared';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { BookingTransitionService } from './booking-transition.service';

it('chặn WORK_DONE của kiểm định khi báo giá còn chờ', async () => {
  const tx = {} as DbClient;
  const bookings = {
    lockById: jest.fn(),
    findById: jest.fn().mockResolvedValue({ status: 'IN_PROGRESS', technicianId: 'tech' }),
    latestQuote: jest.fn().mockResolvedValue({ approved: null }),
    updateStatusIfVersion: jest.fn().mockResolvedValue(0),
  };
  const catalog = { getServiceSummary: jest.fn().mockResolvedValue({ domain: 'INSPECTION' }) };
  const service = new BookingTransitionService(
    ...([{}, bookings, {}, {}, catalog, {}, {}] as unknown as ConstructorParameters<
      typeof BookingTransitionService
    >),
  );
  await expect(
    service.transition(
      'booking',
      'WORK_DONE',
      { kind: 'TECHNICIAN', id: 'tech' },
      {
        photosComplete: true,
        inspectionReported: true,
        checkedItems: requiredJobChecklist.map(({ id }) => id),
      },
      tx,
    ),
  ).rejects.toMatchObject({ message: 'Báo giá đang chờ khách duyệt' });
  expect(bookings.lockById).toHaveBeenCalledWith('booking', tx);
  expect(bookings.updateStatusIfVersion).not.toHaveBeenCalled();
});
