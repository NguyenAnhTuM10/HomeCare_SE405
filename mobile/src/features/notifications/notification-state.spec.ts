import type { NotificationView } from '@homecare/shared';
import {
  badgeText,
  formatNotificationTime,
  markAllReadLocally,
  markReadLocally,
  mergeNotifications,
  presentNotification,
} from './notification-state';

function notification(
  id: string,
  minute: number,
  readAt: string | null = null,
  extra: Partial<NotificationView> = {},
): NotificationView {
  return {
    id,
    type: 'booking.status_changed',
    title: `tiêu đề ${id}`,
    body: `nội dung ${id}`,
    data: { bookingId: 'b1', status: 'ASSIGNED', audience: 'CUSTOMER' },
    readAt,
    createdAt: `2026-12-18T01:${String(minute).padStart(2, '0')}:00.000Z`,
    ...extra,
  };
}

const READ_AT = '2026-12-18T02:00:00.000Z';

describe('mergeNotifications', () => {
  it('keeps newest first and drops duplicates by id', () => {
    const page = [notification('n3', 3), notification('n2', 2)];
    const merged = mergeNotifications(page, [notification('n1', 1), notification('n3', 3)]);
    expect(merged.map(({ id }) => id)).toEqual(['n3', 'n2', 'n1']);
  });

  it('puts a realtime notification on top', () => {
    const merged = mergeNotifications([notification('n1', 1)], [notification('n2', 5)]);
    expect(merged.map(({ id }) => id)).toEqual(['n2', 'n1']);
  });

  it('breaks createdAt ties by id descending, like the server', () => {
    const merged = mergeNotifications([notification('a', 1)], [notification('b', 1)]);
    expect(merged.map(({ id }) => id)).toEqual(['b', 'a']);
  });

  it('keeps an item read when a stale copy says unread', () => {
    const merged = mergeNotifications([notification('n1', 1, READ_AT)], [notification('n1', 1)]);
    expect(merged[0].readAt).toBe(READ_AT);
  });
});

describe('markReadLocally / markAllReadLocally', () => {
  it('marks only the given unread item', () => {
    const items = [notification('n2', 2), notification('n1', 1)];
    const result = markReadLocally(items, 'n1', READ_AT);
    expect(result.map(({ readAt }) => readAt)).toEqual([null, READ_AT]);
  });

  it('keeps the first readAt', () => {
    const first = '2026-12-18T01:30:00.000Z';
    const result = markReadLocally([notification('n1', 1, first)], 'n1', READ_AT);
    expect(result[0].readAt).toBe(first);
  });

  it('marks every unread item and keeps existing readAt', () => {
    const first = '2026-12-18T01:30:00.000Z';
    const result = markAllReadLocally(
      [notification('n2', 2), notification('n1', 1, first)],
      READ_AT,
    );
    expect(result.map(({ readAt }) => readAt)).toEqual([READ_AT, first]);
  });
});

describe('presentNotification', () => {
  it('labels booking updates by audience and colours cancellations', () => {
    expect(presentNotification(notification('n', 1))).toEqual({ label: 'Lịch hẹn', tone: 'sky' });
    expect(
      presentNotification({
        type: 'booking.status_changed',
        data: { bookingId: 'b', status: 'CANCELLED', audience: 'TECHNICIAN' },
      }),
    ).toEqual({ label: 'Công việc', tone: 'rose' });
  });

  it('covers every template and falls back for unknown types', () => {
    expect(presentNotification({ type: 'booking.visit_reminder', data: null }).label).toBe(
      'Nhắc lịch',
    );
    expect(presentNotification({ type: 'booking.quote_proposed', data: null }).label).toBe(
      'Báo giá',
    );
    expect(presentNotification({ type: 'device.maintenance_due', data: null }).label).toBe(
      'Bảo trì',
    );
    expect(presentNotification({ type: 'account.welcome', data: null }).label).toBe('Tài khoản');
    expect(presentNotification({ type: 'dispatch.offer_created', data: null })).toEqual({
      label: 'Việc mới',
      tone: 'sky',
    });
    expect(presentNotification({ type: 'payment.cash_collected', data: null })).toEqual({
      label: 'Thanh toán',
      tone: 'amber',
    });
    expect(
      presentNotification({ type: 'support.future' as NotificationView['type'], data: null }),
    ).toEqual({ label: 'Thông báo', tone: 'slate' });
  });
});

describe('formatNotificationTime', () => {
  const now = new Date('2026-12-18T05:00:00.000Z'); // 12:00 ngày 18/12 giờ Việt Nam

  it('shows only the time for today in Vietnam time', () => {
    expect(formatNotificationTime('2026-12-18T01:05:00.000Z', now)).toBe('08:05');
  });

  it('adds the date for another Vietnamese day', () => {
    // 23:30 UTC ngày 17/12 là 06:30 ngày 18/12 giờ Việt Nam: vẫn là hôm nay.
    expect(formatNotificationTime('2026-12-17T23:30:00.000Z', now)).toBe('06:30');
    expect(formatNotificationTime('2026-12-17T16:59:00.000Z', now)).toBe('23:59 · 17/12/2026');
  });
});

describe('badgeText', () => {
  it('caps at 9+', () => {
    expect(badgeText(3)).toBe('3');
    expect(badgeText(9)).toBe('9');
    expect(badgeText(10)).toBe('9+');
  });
});
// PAY-6: nhãn phân biệt vai trò và màu phản ánh kết luận mà server gửi.
it('hiển thị thông báo kết luận tiền mặt theo người nhận', () => {
  const data = { bookingId: 'b', amount: 215000 };
  expect(
    presentNotification({
      type: 'payment.cash_decided',
      data: { ...data, recipient: 'CUSTOMER', decision: 'PAID' },
    }),
  ).toEqual({ label: 'Thanh toán', tone: 'emerald' });
  expect(
    presentNotification({
      type: 'payment.cash_decided',
      data: { ...data, recipient: 'TECHNICIAN', decision: 'UNPAID' },
    }),
  ).toEqual({ label: 'Thu tiền', tone: 'amber' });
});
