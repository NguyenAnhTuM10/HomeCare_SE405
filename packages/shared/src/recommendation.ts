import { z } from 'zod';
import type { ServiceDomain } from './enums';

/**
 * HC-43: hợp đồng của "Gợi ý cho bạn". Mỗi gợi ý có điểm và danh sách lý do để người dùng hiểu
 * vì sao được đề xuất. Server chấm điểm bằng luật, không dùng mô hình hộp đen.
 */

/** Toạ độ chỉ dùng khi khách cho phép: gửi cả cặp hoặc không gửi gì. */
export const listRecommendationsQuerySchema = z
  .object({
    lat: z.coerce.number().finite().min(-90).max(90).optional(),
    lng: z.coerce.number().finite().min(-180).max(180).optional(),
    limit: z.coerce.number().int().min(1).max(10).default(5),
  })
  .strict()
  .superRefine((query, ctx) => {
    if ((query.lat === undefined) !== (query.lng === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [query.lat === undefined ? 'lat' : 'lng'],
        message: 'Cần gửi cả vĩ độ và kinh độ, hoặc không gửi toạ độ',
      });
    }
  });
export type ListRecommendationsQuery = z.infer<typeof listRecommendationsQuerySchema>;

/** Mã lý do ổn định để app có thể chọn icon/nhóm hiển thị. */
export const RecommendationReasonCode = {
  DEVICE_DUE: 'DEVICE_DUE',
  DEVICE_HEALTH_LOW: 'DEVICE_HEALTH_LOW',
  REMINDER_DUE: 'REMINDER_DUE',
  HISTORY_FREQUENT: 'HISTORY_FREQUENT',
  AREA_TREND: 'AREA_TREND',
  WEATHER_HOT: 'WEATHER_HOT',
  WEATHER_RAIN: 'WEATHER_RAIN',
  NEARBY_TECHNICIANS: 'NEARBY_TECHNICIANS',
  POPULAR: 'POPULAR',
} as const;
export type RecommendationReasonCode =
  (typeof RecommendationReasonCode)[keyof typeof RecommendationReasonCode];

export interface RecommendationReason {
  code: RecommendationReasonCode;
  /** Câu tiếng Việt hiển thị trực tiếp trong mục "Gợi ý cho bạn". */
  text: string;
}

/** Phần dịch vụ app cần để dựng thẻ gợi ý (không lộ dữ liệu nội bộ). */
export interface RecommendationService {
  id: string;
  code: string;
  title: string;
  subtitle: string;
  domain: ServiceDomain;
  basePrice: number;
  durationMin: number;
  responseLabel: string | null;
  demandLabel: string | null;
}

export interface RecommendationItem {
  service: RecommendationService;
  /** Điểm 0..100, do luật cộng lại và chặn trần. */
  score: number;
  reasons: RecommendationReason[];
  /** Thiết bị/nhắc việc tạo ra gợi ý, nếu có; app dùng để mở đúng màn. */
  deviceId: string | null;
  deviceName: string | null;
  reminderId: string | null;
  dueDate: string | null;
}

export interface RecommendationWeather {
  temperatureC: number;
  precipitationMm: number;
  weatherCode: number;
  /** Nhãn tiếng Việt ngắn, ví dụ "Nắng nóng", "Mưa nhẹ". */
  description: string;
}

export interface RecommendationResponse {
  generatedAt: string;
  location: { used: boolean; district: string | null };
  weather: RecommendationWeather | null;
  items: RecommendationItem[];
}

/**
 * HC-79: bản đồ nhiệt nhu cầu cho admin — gom các lịch đã hoàn tất theo khu vực (quận/huyện)
 * và khung giờ (0..23, giờ Việt Nam UTC+7). Không trả toạ độ thô.
 */
export const demandHeatmapQuerySchema = z
  .object({
    days: z.coerce.number().int().min(7).max(180).default(60),
    serviceId: z.string().uuid().optional(),
  })
  .strict();
export type DemandHeatmapQuery = z.infer<typeof demandHeatmapQuerySchema>;

export interface DemandHeatmapCell {
  gridKey: string;
  lat: number;
  lng: number;
  district: string;
  count: number;
}

export interface DemandHeatmapArea {
  district: string;
  total: number;
  /** Số lịch hoàn tất theo từng giờ 0..23 (giờ Việt Nam), luôn đủ 24 phần tử. */
  byHour: number[];
}

export interface DemandHeatmapResponse {
  generatedAt: string;
  days: number;
  totalCompleted: number;
  maxCellCount: number;
  /** Tổng theo giờ 0..23 trên toàn bộ khu vực, luôn đủ 24 phần tử. */
  byHour: number[];
  areas: DemandHeatmapArea[];
  cells: DemandHeatmapCell[];
}
