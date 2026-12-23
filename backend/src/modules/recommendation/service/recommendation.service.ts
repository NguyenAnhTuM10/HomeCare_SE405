import { Injectable } from '@nestjs/common';
import type {
  DemandHeatmapQuery,
  DemandHeatmapResponse,
  ListRecommendationsQuery,
  RecommendationResponse,
  RecommendationService as RecommendationServiceView,
  RecommendationWeather,
  ServiceDomain,
} from '@homecare/shared';
import { BookingQueryService } from '../../booking';
import { CatalogService } from '../../catalog';
import { ProfileService } from '../../profile';
import { TechnicianDirectoryService } from '../../technician';
import { buildDemandHeatmap } from '../domain/demand-heatmap';
import { nearestDistrict } from '../domain/hcmc';
import { scoreRecommendations } from '../domain/recommendation.scoring';
import { WeatherService } from '../weather/weather.service';

/**
 * HC-43: ghép dữ liệu từ các module qua API công khai rồi chấm điểm bằng luật.
 * - profile: thiết bị + nhắc còn mở (không đọc bảng profile trực tiếp).
 * - booking: lịch sử đã hoàn tất + nhu cầu theo ô lưới (không trả toạ độ thô ra ngoài).
 * - catalog: danh mục dịch vụ đang bán.
 * - technician: số KTV đang nhận việc ở quận gần nhất, theo nhóm dịch vụ.
 * - weather: Open-Meteo, cache Redis, lỗi thì bỏ yếu tố thời tiết.
 */
@Injectable()
export class RecommendationService {
  constructor(
    private readonly profile: ProfileService,
    private readonly bookings: BookingQueryService,
    private readonly catalog: CatalogService,
    private readonly technicians: TechnicianDirectoryService,
    private readonly weather: WeatherService,
  ) {}

  async getRecommendations(
    userId: string,
    query: ListRecommendationsQuery,
  ): Promise<RecommendationResponse> {
    const [services, devices, reminders, history] = await Promise.all([
      this.catalog.listServices(),
      this.profile.listDeviceFacts(userId),
      this.profile.listOpenReminderFacts(userId),
      this.bookings.getCustomerServiceHistory(userId),
    ]);

    const hasLocation = query.lat !== undefined && query.lng !== undefined;
    let district: string | null = null;
    let weather: RecommendationWeather | null = null;
    let area: Array<{ serviceId: string; count: number }> = [];
    let nearbyTechnicians: Partial<Record<ServiceDomain, number>> = {};

    if (hasLocation) {
      const nearest = nearestDistrict(query.lat!, query.lng!);
      district = nearest.name;
      const [currentWeather, areaRows, nearby] = await Promise.all([
        this.weather.getCurrent(query.lat!, query.lng!),
        this.bookings.getAreaServiceDemand(query.lat!, query.lng!),
        this.technicians.countAvailableByDomain(nearest.name),
      ]);
      weather = currentWeather;
      nearbyTechnicians = nearby;

      // Gộp nhiều ô lưới quanh khách thành một con số theo dịch vụ trước khi chấm điểm.
      const byService = new Map<string, number>();
      for (const row of areaRows) {
        byService.set(row.serviceId, (byService.get(row.serviceId) ?? 0) + row.count);
      }
      area = [...byService.entries()].map(([serviceId, count]) => ({ serviceId, count }));
    }

    const items = scoreRecommendations({
      // ServiceView của catalog có đúng các trường RecommendationService cần.
      services: services as RecommendationServiceView[],
      devices,
      reminders,
      history,
      area,
      weather,
      nearbyTechnicians,
      district,
    }).slice(0, query.limit);

    return {
      generatedAt: new Date().toISOString(),
      location: { used: hasLocation, district },
      weather,
      items,
    };
  }

  /** HC-79: bản đồ nhiệt nhu cầu cho admin (đọc lịch đã hoàn tất qua cổng công khai của booking). */
  async getDemandHeatmap(query: DemandHeatmapQuery): Promise<DemandHeatmapResponse> {
    const rows = await this.bookings.getCompletedDemandRows(query.days, query.serviceId);
    return buildDemandHeatmap(rows, query.days);
  }
}
