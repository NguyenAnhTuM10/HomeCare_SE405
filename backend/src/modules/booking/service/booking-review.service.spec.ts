// Kiểm thử service đánh giá theo HC-101.
// Ghi đánh giá và tính lại điểm phải dùng cùng giao dịch để tránh lệch điểm.
import { bookingReviewSchema } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { BookingReviewService } from './booking-review.service';
import * as technician from '../../technician';

jest.mock('../../technician', () => ({
  lockTechnicianRating: jest.fn(),
  setTechnicianRating: jest.fn(),
}));

describe('HC-101', () => {
  function setup(hasReview: boolean) {
    const tx = { id: Symbol('transaction') };
    const bookings = {
      lockOwnedById: jest.fn().mockResolvedValue(true),
      findOwnedById: jest.fn().mockResolvedValue({
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        technicianId: 'technician',
      }),
      hasReview: jest.fn().mockResolvedValue(hasReview),
      createReview: jest.fn(),
      averageTechnicianStars: jest.fn().mockResolvedValue(4.5),
    };
    const audit = { record: jest.fn() };
    const outbox = { enqueue: jest.fn() };
    const service = new BookingReviewService(
      { $transaction: (run: (db: typeof tx) => Promise<unknown>) => run(tx) } as never,
      bookings as never,
      audit as never,
      outbox as never,
    );
    return { service, bookings, tx, audit, outbox };
  }

  it('ghi nhận xét trống là null và tính điểm trong cùng giao dịch', async () => {
    const { service, bookings, tx, audit, outbox } = setup(false);
    await service.submit('booking', 'customer', { stars: 5, comment: '' });
    expect(bookings.hasReview).toHaveBeenCalledWith('booking', tx);
    expect(bookings.createReview).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: 'booking',
        technicianId: 'technician',
        stars: 5,
        comment: null,
      }),
      tx,
    );
    expect(bookings.averageTechnicianStars).toHaveBeenCalledWith('technician', tx);
    expect(technician.lockTechnicianRating).toHaveBeenCalledWith(tx, 'technician');
    expect(technician.setTechnicianRating).toHaveBeenCalledWith(tx, 'technician', 4.5);
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), tx);
    expect(outbox.enqueue).toHaveBeenCalledWith(tx, expect.anything());
  });

  it('không tính lại điểm khi lịch đã được đánh giá', async () => {
    const { service, bookings, tx } = setup(true);
    await expect(service.submit('booking', 'customer', { stars: 5 })).rejects.toBeInstanceOf(
      AppException,
    );
    expect(bookings.hasReview).toHaveBeenCalledWith('booking', tx);
    expect(bookings.createReview).not.toHaveBeenCalled();
    expect(bookings.averageTechnicianStars).not.toHaveBeenCalled();
  });

  it.each([
    { stars: 0 },
    {
      stars: 4,
      details: {
        checklist: { scope: true, result: false },
        punctuality: 5,
        quality: 4,
        attitude: 3,
      },
    },
    {
      stars: 4,
      details: {
        checklist: { scope: true, result: false, cleanup: true },
        punctuality: 0,
        quality: 4,
        attitude: 3,
      },
    },
    { stars: 6 },
    { stars: 2.5 },
    { stars: '5' },
    { stars: 4, technicianId: 'fake' },
    { stars: 2, comment: 'x'.repeat(501) },
  ])('rejects %j', (body) => {
    expect(bookingReviewSchema.safeParse(body).success).toBe(false);
  });
  it.each([null, 'customer'])(
    'rejects missing or self-assigned technician %s',
    async (technicianId) => {
      const service = new BookingReviewService(
        { $transaction: (run: () => Promise<unknown>) => run() } as never,
        {
          lockOwnedById: jest.fn(),
          findOwnedById: () => ({ status: 'COMPLETED', paymentStatus: 'PAID', technicianId }),
        } as never,
        {} as never,
        {} as never,
      );
      await expect(service.submit('booking', 'customer', { stars: 5 })).rejects.toBeInstanceOf(
        AppException,
      );
    },
  );
});
