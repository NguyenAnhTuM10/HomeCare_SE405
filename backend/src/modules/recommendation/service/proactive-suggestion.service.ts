import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { AppConfig } from '../../../common/config/app-config';
import { REDIS } from '../../../infra/redis/redis.module';
import { NotificationsService } from '../../notifications';
import { ProfileService } from '../../profile';
import {
  buildSuggestionMessage,
  hasMeaningfulTrigger,
  isSuggestionHour,
  vietnamDay,
} from '../domain/suggestion.message';
import { RecommendationService } from './recommendation.service';

const BATCH_SIZE = 500;

/**
 * HC-48: mỗi ngày chọn tối đa một gợi ý có lý do thật cho từng khách và gửi qua notifications
 * (in-app + push; push bị chặn khi khách tắt "Cảnh báo đến hạn bảo trì vật dụng").
 * - Số liệu trong nội dung (nhiệt độ, số ngày quá hạn, số KTV) lấy từ lần chấm điểm ngay lúc gửi.
 * - Giới hạn tần suất: khóa Redis theo ngày dùng chung các replica + dedupeKey theo (user, ngày)
 *   trong bảng notifications, nên mỗi khách nhận tối đa 1 gợi ý/ngày kể cả khi job chạy lại.
 */
@Injectable()
export class ProactiveSuggestionService {
  private readonly logger = new Logger(ProactiveSuggestionService.name);

  constructor(
    private readonly recommendations: RecommendationService,
    private readonly profile: ProfileService,
    private readonly notifications: NotificationsService,
    private readonly config: AppConfig,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Một lượt quét hằng ngày. Trả số khách được gửi (hoặc đã có thông báo trong ngày). */
  async tick(now = new Date()): Promise<number> {
    // Kiểm tra giờ trước để lượt ban đêm không chiếm khóa của cả ngày.
    if (!isSuggestionHour(now)) return 0;

    const day = vietnamDay(now);
    // Chỉ một replica giành được khóa mỗi ngày; lỗi Redis thì bỏ lượt để tránh gửi trùng.
    const locked = await this.redis
      .set(this.dayLockKey(day), '1', 'EX', 23 * 60 * 60, 'NX')
      .catch(() => null);
    if (locked !== 'OK') return 0;

    let sent = 0;
    let lastUserId: string | undefined;
    // Đọc hết khách theo lô: chỉ lấy một lô thì khách có id đứng sau không bao giờ nhận được gợi ý.
    for (;;) {
      const userIds = await this.profile.listSuggestionCandidateUserIds(lastUserId, BATCH_SIZE);
      for (const userId of userIds) {
        try {
          if (await this.suggestForUser(userId, day)) sent += 1;
        } catch (error) {
          // Một khách lỗi (ví dụ Open-Meteo chập chờn) không chặn các khách khác.
          this.logger.warn({ err: error, userId }, 'Proactive suggestion failed for user');
        }
      }
      if (userIds.length < BATCH_SIZE) return sent;
      lastUserId = userIds[userIds.length - 1];
    }
  }

  /** Dựng và gửi gợi ý cho một khách. Trả false nếu không có lý do đủ thật để làm phiền khách. */
  async suggestForUser(userId: string, day: string): Promise<boolean> {
    const location = await this.profile.getSuggestionLocation(userId);
    const response = await this.recommendations.getRecommendations(userId, {
      ...(location ? { lat: location.lat, lng: location.lng } : {}),
      limit: 1,
    });
    const top = response.items[0];
    if (!top || !hasMeaningfulTrigger(top)) return false;

    await this.notifications.send(
      userId,
      'recommendation.suggested',
      {
        serviceId: top.service.id,
        serviceCode: top.service.code,
        serviceTitle: top.service.title,
        message: buildSuggestionMessage(top),
        deviceId: top.deviceId,
      },
      { dedupeKey: `recommendation:${userId}:${day}` },
    );
    return true;
  }

  private dayLockKey(day: string): string {
    return `${this.config.get('QUEUE_PREFIX')}:recommendation:push:day:${day}`;
  }
}
