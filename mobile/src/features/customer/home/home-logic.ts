/**
 * "Việc của nhà mình" ở trang chủ: gom lịch thợ, đơn hàng và cảnh báo thiết bị thành tối đa ba việc, việc gấp lên trước.
 * Hàm thuần để kiểm bằng unit test; dữ liệu và quyền đều do server quyết định.
 */
import type { CustomerHomeOverview, PurchaseOrder, SellerOrderView } from '@homecare/shared';

export type TodayKind = 'TECHNICIAN' | 'BOOKING' | 'ORDER' | 'PAY' | 'DEVICE';
export type TodayItem = {
  key: string;
  kind: TodayKind;
  title: string;
  line: string;
  action: string;
  href: { pathname: string; params?: Record<string, string> };
};

export const TODAY_MAX = 3;

const vn = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', ...options });

/** "17:43 hôm nay", "09:00 ngày mai", xa hơn thì kèm thứ và ngày. */
export function when(iso: string, now = Date.now()) {
  const date = new Date(iso);
  const time = vn(date, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const day = (at: Date) => vn(at, { day: '2-digit', month: '2-digit', year: 'numeric' });
  if (day(date) === day(new Date(now))) return `${time} hôm nay`;
  if (day(date) === day(new Date(now + 86_400_000))) return `${time} ngày mai`;
  return `${time} ${vn(date, { weekday: 'long' }).toLowerCase()}, ${vn(date, { day: '2-digit', month: '2-digit' }).replace('-', '/')}`;
}

const goods = (group: SellerOrderView) =>
  group.items[0]!.title + (group.items.length > 1 ? ` và ${group.items.length - 1} món khác` : '');

function bookingItems(
  { trackedBooking, upcomingBookings }: CustomerHomeOverview,
  now: number,
): TodayItem[] {
  const moving = trackedBooking?.status === 'EN_ROUTE';
  const items: TodayItem[] = [];
  if (trackedBooking)
    items.push({
      key: trackedBooking.id,
      kind: ['EN_ROUTE', 'ARRIVED', 'IN_PROGRESS'].includes(trackedBooking.status)
        ? 'TECHNICIAN'
        : 'BOOKING',
      title: moving
        ? 'Thợ đang tới'
        : trackedBooking.status === 'ARRIVED'
          ? 'Thợ đã tới nhà bạn'
          : trackedBooking.status === 'IN_PROGRESS'
            ? 'Thợ đang làm việc'
            : 'Đã có thợ nhận lịch',
      line: `${trackedBooking.serviceTitle} · ${when(trackedBooking.scheduledStart, now)}`,
      action: moving ? 'Xem bản đồ' : 'Xem lịch',
      href: {
        pathname: moving ? '/customer/tracking' : '/customer/schedule',
        params: { bookingId: trackedBooking.id },
      },
    });
  const next = upcomingBookings.find(({ id }) => id !== trackedBooking?.id);
  if (next)
    items.push({
      key: next.id,
      kind: 'BOOKING',
      title: next.status === 'PENDING_DISPATCH' ? 'Đang tìm thợ cho bạn' : 'Lịch sắp tới',
      line: `${next.serviceTitle} · ${when(next.scheduledStart, now)}`,
      action: 'Xem lịch',
      href: { pathname: '/customer/schedule', params: { bookingId: next.id } },
    });
  return items;
}

function orderItems(purchases: PurchaseOrder[], now: number): TodayItem[] {
  const items: TodayItem[] = [];
  for (const order of purchases)
    for (const group of order.groups) {
      const href = {
        pathname: '/customer/market/orders/[id]',
        params: { id: order.id, group: group.id },
      };
      if (group.status === 'DELIVERED' && !group.returnRequest)
        items.push({
          key: group.id,
          kind: 'ORDER',
          title: 'Hàng đã tới, bạn kiểm tra nhé',
          line: goods(group),
          action: 'Xác nhận',
          href,
        });
      else if (group.status === 'PENDING_PAYMENT' && Date.parse(order.holdUntil) > now)
        items.push({
          key: group.id,
          kind: 'PAY',
          title: 'Đơn đang chờ thanh toán',
          line: goods(group),
          action: 'Thanh toán',
          href,
        });
      else if (group.status === 'SHIPPING' || group.status === 'AWAITING_PICKUP')
        items.push({
          key: group.id,
          kind: 'ORDER',
          title:
            group.status === 'SHIPPING' ? 'Hàng đang tới nhà bạn' : 'Người bán đang chuẩn bị hàng',
          line: goods(group),
          action: 'Theo dõi',
          href,
        });
    }
  return items;
}

function deviceItems({ alerts }: CustomerHomeOverview): TodayItem[] {
  return alerts.map((alert) => ({
    key: alert.id,
    kind: 'DEVICE',
    title: alert.title,
    line: alert.description,
    action: 'Xem máy',
    href: { pathname: '/devices' },
  }));
}

/** Gấp nhất trước: thợ đang tới, hàng chờ xác nhận, đơn sắp hết giờ giữ, lịch, đơn đang giao, máy cần chăm. */
const rank = ({ kind, action }: TodayItem) =>
  kind === 'TECHNICIAN'
    ? 0
    : action === 'Xác nhận'
      ? 1
      : kind === 'PAY'
        ? 2
        : kind === 'BOOKING'
          ? 3
          : kind === 'ORDER'
            ? 4
            : 5;

export function todayItems(
  overview: CustomerHomeOverview | undefined,
  purchases: PurchaseOrder[] | undefined,
  now = Date.now(),
): TodayItem[] {
  const all = [
    ...(overview ? bookingItems(overview, now) : []),
    ...orderItems(purchases ?? [], now),
    ...(overview ? deviceItems(overview) : []),
  ];
  // sort giữ nguyên thứ tự các việc cùng hạng.
  return all.sort((a, b) => rank(a) - rank(b)).slice(0, TODAY_MAX);
}

/** Lời chào theo giờ Việt Nam. */
export function greeting(name: string, now = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now),
  );
  const part = hour < 11 ? 'Chào buổi sáng' : hour < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
  return `${part}, ${name}`;
}
