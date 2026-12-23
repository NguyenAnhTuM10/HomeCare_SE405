import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { NotificationsModule } from '../notifications';
import { ProfileModule } from '../profile';
import { TechnicianModule } from '../technician';
import { AdminDemandHeatmapController } from './controller/admin-demand-heatmap.controller';
import { RecommendationController } from './controller/recommendation.controller';
import { ProactiveSuggestionService } from './service/proactive-suggestion.service';
import { RecommendationService } from './service/recommendation.service';
import { WeatherService } from './weather/weather.service';

/**
 * HC-43: gợi ý theo ngữ cảnh. Chỉ gọi service công khai của các module khác qua `index.ts`;
 * không truy vấn bảng của profile/booking/catalog/technician.
 */
@Module({
  imports: [ProfileModule, BookingModule, CatalogModule, TechnicianModule, NotificationsModule],
  controllers: [RecommendationController, AdminDemandHeatmapController],
  providers: [RecommendationService, WeatherService, ProactiveSuggestionService],
  exports: [RecommendationService, ProactiveSuggestionService],
})
export class RecommendationModule {}
