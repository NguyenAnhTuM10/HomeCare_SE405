import { bookingReviewSchema } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { BookingReviewService } from './booking-review.service';

describe('HC-101', () => {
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
