import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppConfig } from '../../../common/config/app-config';
import { ProactiveSuggestionService } from '../service/proactive-suggestion.service';

/**
 * HC-48 (worker): gọi ProactiveSuggestionService theo chu kỳ. Bản thân service khóa theo ngày
 * bằng Redis nên nhiều worker replica cũng chỉ gửi một lượt/ngày.
 */
@Injectable()
export class RecommendationPushScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RecommendationPushScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly suggestions: ProactiveSuggestionService,
    private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    const every = this.config.get('RECOMMENDATION_PUSH_POLL_MS');
    this.timer = setInterval(() => void this.run(), every);
    this.logger.log(`Proactive suggestion poll every ${every}ms`);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.suggestions.tick();
    } catch (error) {
      this.logger.error({ err: error }, 'Proactive suggestion tick failed');
      return 0;
    } finally {
      this.running = false;
    }
  }
}
