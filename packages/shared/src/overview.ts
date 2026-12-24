import type { BookingStatus, PaymentMethod, PaymentStatus, ServiceDomain } from './enums';
import type { DeviceTone } from './profile';

/**
 * HC-98: hợp đồng API tổng quan trang chủ khách hàng. Chỉ gom dữ liệu tài khoản của chính khách
 * (thiết bị, cảnh báo, lịch sắp tới, thanh toán gần đây); mục "Gợi ý cho bạn" do app gọi thẳng
 * API gợi ý HC-43, không nằm trong hợp đồng này.
 */
export type HomeAlertLevel = 'high' | 'medium';
export type HomeAlertKind = 'device' | 'reminder';

export interface HomeOverviewAlert {
  id: string;
  kind: HomeAlertKind;
  title: string;
  description: string;
  level: HomeAlertLevel;
  deviceId: string | null;
  reminderId: string | null;
}

export interface HomeOverviewDevice {
  id: string;
  name: string;
  room: string;
  status: string;
  health: number;
  tone: DeviceTone;
  nextService: string;
}

export interface HomeOverviewBooking {
  id: string;
  code: string;
  serviceTitle: string;
  domain: ServiceDomain;
  scheduledStart: string;
  status: BookingStatus;
  addressLabel: string | null;
}

export interface HomeOverviewPayment {
  id: string;
  bookingId: string;
  serviceTitle: string;
  amount: number;
  status: PaymentStatus;
  method: PaymentMethod;
  paidAt: string | null;
  createdAt: string;
}

export interface CustomerHomeOverview {
  generatedAt: string;
  stats: {
    devices: number;
    devicesNeedingAttention: number;
    alerts: number;
    upcomingBookings: number;
    recentPayments: number;
  };
  devices: HomeOverviewDevice[];
  alerts: HomeOverviewAlert[];
  upcomingBookings: HomeOverviewBooking[];
  /** Lịch cần theo dõi nhất: thợ đang tới, đã đến, đang làm, rồi mới tới lịch vừa có thợ; null khi chưa có. */
  trackedBooking: HomeOverviewBooking | null;
  recentPayments: HomeOverviewPayment[];
}

/** Kết quả đọc thanh toán gần đây của một khách (dùng nội bộ giữa payments và profile). */
export interface CustomerRecentPaymentPage {
  total: number;
  items: HomeOverviewPayment[];
}
