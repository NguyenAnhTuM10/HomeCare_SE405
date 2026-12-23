import type { BookingReview } from '@homecare/shared';
import type { BookingQueryService } from '../../booking';
import type { SupportTicketService } from '../service/support-ticket.service';
import { LowReviewListener } from './low-review.listener';

const bookingId = '0193d7a4-0000-7000-8000-0000000000aa';
const customerId = '0193d7a4-0000-7000-8000-0000000000bb';
/** Payload thật của BookingReviewService: listener chỉ dùng bookingId. */
const event = {
  bookingId,
  technicianId: '0193d7a4-0000-7000-8000-0000000000cc',
  stars: 5,
  rating: 4.5,
};

describe('LowReviewListener (HC-124)', () => {
  const getDisputeContext = jest.fn();
  const getOwnedDetail = jest.fn();
  const openFromReview = jest.fn();
  const listener = new LowReviewListener(
    { getDisputeContext, getOwnedDetail } as unknown as BookingQueryService,
    { openFromReview } as unknown as SupportTicketService,
  );
  const saved = (review: BookingReview) =>
    getOwnedDetail.mockResolvedValue({ code: 'HC-261223-0123456789AB', review });

  beforeEach(() => {
    jest.resetAllMocks();
    getDisputeContext.mockResolvedValue({ customerId });
  });

  it("opens the customer's ticket from the saved review, not from the payload", async () => {
    saved({ stars: 2, comment: 'Còn bụi ở bếp' });

    await listener.onReviewSubmitted(event);

    expect(getOwnedDetail).toHaveBeenCalledWith(bookingId, customerId);
    expect(openFromReview.mock.calls).toEqual([
      [
        {
          customerId,
          bookingId,
          message: [
            'Bạn đã đánh giá 2 sao cho lịch HC-261223-0123456789AB.',
            'Nhận xét của bạn: "Còn bụi ở bếp"',
            'Nhân viên HomeCare sẽ xem và phản hồi tại đây.',
          ].join('\n'),
        },
      ],
    ]);
  });

  it('opens nothing when the review needs no staff', async () => {
    saved({ stars: 3 });

    await listener.onReviewSubmitted(event);

    expect(openFromReview).not.toHaveBeenCalled();
  });

  it('rejects when the event is malformed or a step fails', async () => {
    await expect(listener.onReviewSubmitted({ stars: 1 })).rejects.toThrow();
    expect(getDisputeContext).not.toHaveBeenCalled();

    saved({ stars: 1 });
    openFromReview.mockRejectedValue(new Error('db down'));
    await expect(listener.onReviewSubmitted(event)).rejects.toThrow('db down');
  });
});
