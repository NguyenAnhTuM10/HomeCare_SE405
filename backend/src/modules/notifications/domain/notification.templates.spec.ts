// Unit mẫu thông báo, gồm cách hiển thị số tiền mặt HC-105.
import { notifiesOnStatus, render } from './notification.templates';

describe('notification templates', () => {
  it('words a booking status differently for the customer and the technician', () => {
    const data = { bookingId: 'b1', status: 'ASSIGNED' } as const;
    expect(render('booking.status_changed', { ...data, audience: 'CUSTOMER' }).body).toBe(
      'Đơn của bạn đã được gán kỹ thuật viên.',
    );
    expect(render('booking.status_changed', { ...data, audience: 'TECHNICIAN' }).body).toBe(
      'Bạn được giao một đơn mới.',
    );
  });

  it.each([
    ['CUSTOMER', 'ASSIGNED', true],
    ['CUSTOMER', 'EN_ROUTE', true],
    ['CUSTOMER', 'ARRIVED', true],
    ['CUSTOMER', 'WORK_DONE', true],
    ['CUSTOMER', 'CANCELLED', true],
    ['CUSTOMER', 'PENDING_DISPATCH', false],
    ['CUSTOMER', 'IN_PROGRESS', false],
    ['CUSTOMER', 'COMPLETED', false],
    ['TECHNICIAN', 'ASSIGNED', true],
    ['TECHNICIAN', 'CANCELLED', true],
    ['TECHNICIAN', 'EN_ROUTE', false],
  ] as const)('notifies the %s on %s: %s', (audience, status, expected) => {
    expect(notifiesOnStatus(audience, status)).toBe(expected);
  });

  // PAY-6: giữ đúng số tiền và chỉ dẫn để khách đối chiếu.
  it('formats the cash amount in Vietnamese dong', () => {
    expect(render('payment.cash_collected', { bookingId: 'b1', amount: 215_000 })).toEqual({
      title: 'Đã ghi nhận tiền mặt',
      body: 'Kỹ thuật viên đã ghi nhận thu 215.000 đ tiền mặt. Nếu chưa đúng, hãy nhắn HomeCare trong mục Chat hỗ trợ.',
    });
  });

  // HC-48: nội dung push lấy nguyên câu lý do đã dựng từ dữ liệu thật.
  it('uses the proactive suggestion message as the push body', () => {
    expect(
      render('recommendation.suggested', {
        serviceId: 's1',
        serviceCode: 'cleaning-aircon',
        serviceTitle: 'Vệ sinh máy lạnh',
        message: 'Trời nóng 37°C — nên vệ sinh máy lạnh. Đặt "Vệ sinh máy lạnh" ngay nếu bạn cần.',
        deviceId: null,
      }),
    ).toEqual({
      title: 'Gợi ý chăm sóc nhà',
      body: 'Trời nóng 37°C — nên vệ sinh máy lạnh. Đặt "Vệ sinh máy lạnh" ngay nếu bạn cần.',
    });
  });

  it('shows the visit time in Vietnam time', () => {
    const { body } = render('booking.visit_reminder', {
      bookingId: 'b1',
      scheduledAt: '2026-12-10T02:30:00.000Z',
    });
    expect(body).toContain('09:30');
    expect(body).toContain('10/12/2026');
  });

  it('tells the technician to answer a job offer before its deadline, in Vietnam time', () => {
    const { title, body } = render('dispatch.offer_created', {
      bookingId: 'b1',
      offerId: 'o1',
      expiresAt: '2026-12-10T02:30:00.000Z',
    });
    expect(title).toBe('Có việc mới');
    expect(body).toContain('09:30');
    expect(body).toContain('10/12/2026');
  });

  it('báo bài mới và video mới, cùng nội dung cho người theo dõi và bạn bè', () => {
    const data = { postId: 'p1', name: 'Hà T.', excerpt: 'Mẹo lau bếp', isVideo: false };
    const post = { title: 'Hà T. vừa đăng bài mới', body: 'Mẹo lau bếp' };
    expect(render('community.new_post', data)).toEqual(post);
    expect(render('community.friend_post', data)).toEqual(post);
    expect(render('community.new_post', { ...data, isVideo: true }).title).toBe(
      'Hà T. vừa đăng video mới',
    );
  });
});
