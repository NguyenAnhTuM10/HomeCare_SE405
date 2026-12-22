import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { DemandHeatmapQuery, DemandHeatmapResponse } from '@homecare/shared';
import { Roles } from '../../identity';
import { DemandHeatmapQueryDto } from '../dto/admin-demand-heatmap.dto';
import { RecommendationService } from '../service/recommendation.service';

/** HC-79: admin xem bản đồ nhiệt nhu cầu theo khu vực và khung giờ. */
@Roles('ADMIN')
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/demand-heatmap')
export class AdminDemandHeatmapController {
  constructor(private readonly recommendations: RecommendationService) {}

  @Get()
  get(@Query() query: DemandHeatmapQueryDto): Promise<DemandHeatmapResponse> {
    return this.recommendations.getDemandHeatmap(query as DemandHeatmapQuery);
  }
}
