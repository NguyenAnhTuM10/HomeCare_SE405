import { Module } from '@nestjs/common';
import { RecommendationPushScheduler } from './processor/recommendation-push.scheduler';
import { RecommendationModule } from './recommendation.module';

/** `worker` role: chạy job gợi ý chủ động (HC-48) mỗi ngày. */
@Module({
  imports: [RecommendationModule],
  providers: [RecommendationPushScheduler],
})
export class RecommendationWorkerModule {}
