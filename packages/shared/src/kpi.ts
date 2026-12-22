/**
 * HC-129: hợp đồng API KPI vận hành cho admin. Mọi số liệu tính trên các đơn được tạo trong
 * khoảng [from, to) (mốc ISO có độ lệch múi giờ, tối đa 366 ngày). Ngày trong `daily` là ngày
 * Việt Nam (UTC+7).
 */
import { z } from 'zod';

const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

const rangeFields = {
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
};

function validRange({ from, to }: { from: string; to: string }): boolean {
  const duration = Date.parse(to) - Date.parse(from);
  return duration > 0 && duration <= MAX_RANGE_MS;
}

const rangeMessage = {
  path: ['to'],
  message: 'Mốc kết thúc phải sau mốc bắt đầu và cách tối đa 366 ngày',
};

export const adminKpiQuerySchema = z.object(rangeFields).strict().refine(validRange, rangeMessage);
export type AdminKpiQuery = z.output<typeof adminKpiQuerySchema>;

/** Các chỉ số có thể bấm để xem danh sách đơn gốc (HC-131). */
export const adminKpiMetricSchema = z.enum([
  'total',
  'cancelled',
  'accept',
  'on-time',
  'complaint',
  'redo',
  'rating',
]);
export type AdminKpiMetric = z.output<typeof adminKpiMetricSchema>;

export const adminKpiBookingsQuerySchema = z
  .object({ ...rangeFields, metric: adminKpiMetricSchema })
  .strict()
  .refine(validRange, rangeMessage);
export type AdminKpiBookingsQuery = z.output<typeof adminKpiBookingsQuerySchema>;

export interface AdminKpiTotals {
  totalBookings: number;
  cancelledBookings: number;
  /** Tỷ lệ 0..1, null khi chưa có đơn trong khoảng. */
  cancelRate: number | null;
  acceptedBookings: number;
  /** Thời gian trung bình từ lúc tạo đơn đến lúc KTV nhận ca (giây). */
  averageAcceptSeconds: number | null;
  arrivedBookings: number;
  onTimeBookings: number;
  /** Tỷ lệ 0..1 trên các đơn đã có mốc ARRIVED (đúng giờ = đến trước kế hoạch + 10 phút). */
  onTimeRate: number | null;
  disputedBookings: number;
  /** Tỷ lệ 0..1 trên tổng đơn tạo trong khoảng. */
  complaintRate: number | null;
  redoBookings: number;
  redoRate: number | null;
  ratingCount: number;
  averageRating: number | null;
}

export interface AdminKpiDailyPoint {
  date: string;
  totalBookings: number;
  cancelledBookings: number;
  completedBookings: number;
  arrivedBookings: number;
  onTimeBookings: number;
  averageRating: number | null;
}

export interface AdminKpiResponse {
  from: string;
  to: string;
  generatedAt: string;
  totals: AdminKpiTotals;
  daily: AdminKpiDailyPoint[];
}

export interface AdminKpiBookingItem {
  id: string;
  code: string;
  customerName: string;
  serviceTitle: string;
  status: string;
  scheduledStart: string;
  createdAt: string;
  /** Chi tiết ngắn theo chỉ số đang xem (ví dụ thời gian nhận ca, số sao). */
  note: string | null;
}

export interface AdminKpiBookingsResponse {
  metric: AdminKpiMetric;
  from: string;
  to: string;
  total: number;
  items: AdminKpiBookingItem[];
}
