/**
 * Layer service: người dùng có đang bị khóa mục đồ cũ không (spec §6.6), và chống lọt khi khóa đúng lúc họ thao tác.
 *
 * Lệnh ghi của khách và lệnh khóa tài khoản cùng xin một khóa
 * theo người dùng (`pg_advisory_xact_lock`) nên một trong hai phải xong trước: hoặc thao tác thấy đã bị khóa, hoặc lệnh
 * khóa thấy tin vừa đăng và ẩn nó. Thứ tự khóa toàn hệ thống: booking → người dùng (theo id tăng dần) → tin → đề nghị.
 * Spring: @Service. Đường đi: các service ghi dữ liệu của khách → đây → ResaleModerationRepository.
 */
import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { ResaleModerationRepository } from '../repository/resale-moderation.repository';

@Injectable()
export class ResaleAccessService {
  constructor(private readonly moderation: ResaleModerationRepository) {}

  // Khóa chung với lệnh khóa người dùng rồi mới kiểm; bị khóa thì RESALE_BLOCKED_USER (403).
  async assertAllowed(userId: string, tx: DbClient): Promise<void> {
    await this.lockAndAssertAllowed(userId, [], tx);
  }

  // §6.8–6.9: chỉ người thao tác nhận 403, lỗi của người còn lại tùy nghiệp vụ.
  async lockAndAssertAllowed(
    actorId: string,
    participantIds: readonly string[],
    tx: DbClient,
  ): Promise<void> {
    await this.lockUsers([actorId, ...participantIds], tx);
    if (await this.moderation.activeBlock(actorId, tx))
      throw new AppException('RESALE_BLOCKED_USER', 'Bạn đã bị khóa mục đồ cũ', 403);
  }

  // Xin khóa cho nhiều người theo thứ tự id tăng dần để không khóa chéo.
  async lockUsers(userIds: readonly string[], tx: DbClient): Promise<void> {
    for (const id of [...new Set(userIds.map((id) => id.toLowerCase()))].sort())
      await this.moderation.lockUser(id, tx);
  }
}
