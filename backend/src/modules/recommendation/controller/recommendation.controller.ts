import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ListRecommendationsQuery, RecommendationResponse } from '@homecare/shared';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { ListRecommendationsQueryDto } from '../dto/recommendation.dto';
import { RecommendationService } from '../service/recommendation.service';

/**
 * HC-43: "Gợi ý cho bạn" cho chính khách đang đăng nhập. Toạ độ là tuỳ chọn — chỉ dùng khi app
 * đã xin quyền vị trí; không gửi thì vẫn có gợi ý từ thiết bị/lịch sử.
 */
@Roles('CUSTOMER')
@ApiTags('recommendation')
@ApiBearerAuth()
@Controller('recommendations')
export class RecommendationController {
  constructor(private readonly recommendations: RecommendationService) {}

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListRecommendationsQueryDto,
  ): Promise<RecommendationResponse> {
    return this.recommendations.getRecommendations(user.id, query as ListRecommendationsQuery);
  }
}
