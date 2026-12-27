import type { BookingReview } from '@homecare/shared';
import { reviewTicketMessage } from './review-ticket.policy';

const CODE = 'HC-261223-0123456789AB';
const passed = { scope: true, result: true, cleanup: true };
const details = (
  checklist: NonNullable<BookingReview['details']>['checklist'],
  score = 5,
): BookingReview['details'] => ({
  checklist,
  punctuality: score,
  quality: score,
  attitude: score,
});

describe('reviewTicketMessage (HC-124)', () => {
  it.each([1, 2])('opens a ticket for %s stars even when every item passed', (stars) => {
    expect(reviewTicketMessage(CODE, { stars, details: details(passed) })).toBe(
      [
        `Bạn đã đánh giá ${stars} sao cho lịch ${CODE}.`,
        'Nhân viên HomeCare sẽ xem và phản hồi tại đây.',
      ].join('\n'),
    );
  });

  it('opens a ticket for a failed item whatever the stars', () => {
    const review = { stars: 5, details: details({ ...passed, cleanup: false }) };

    expect(reviewTicketMessage(CODE, review)).toBe(
      [
        `Bạn đã đánh giá 5 sao cho lịch ${CODE}.`,
        'Không đạt: "Thợ đã dọn sạch khu vực làm việc"',
        'Nhân viên HomeCare sẽ xem và phản hồi tại đây.',
      ].join('\n'),
    );
  });

  it('lists the failed items in checklist order and keeps the comment as written', () => {
    const review = {
      stars: 2,
      details: details({ cleanup: false, result: false, scope: true }),
      comment: 'Còn bụi ở bếp\nChưa lau cửa sổ',
    };

    expect(reviewTicketMessage(CODE, review)).toBe(
      [
        `Bạn đã đánh giá 2 sao cho lịch ${CODE}.`,
        'Không đạt: "Thợ đã kiểm tra kết quả", "Thợ đã dọn sạch khu vực làm việc"',
        'Nhận xét của bạn: "Còn bụi ở bếp\nChưa lau cửa sổ"',
        'Nhân viên HomeCare sẽ xem và phản hồi tại đây.',
      ].join('\n'),
    );
  });

  it('looks at the stars only when the review has no details', () => {
    expect(reviewTicketMessage(CODE, { stars: 2 })).not.toBeNull();
    expect(reviewTicketMessage(CODE, { stars: 3 })).toBeNull();
  });

  it('opens nothing from 3 stars with every item passed, even with low criterion scores', () => {
    const review = { stars: 3, details: details(passed, 1), comment: 'Tạm được' };

    expect(reviewTicketMessage(CODE, review)).toBeNull();
  });
});
