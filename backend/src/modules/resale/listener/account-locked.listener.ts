/**
 * Layer listener, chỉ ở worker: tài khoản bị admin khóa thì tin đang đăng cũng phải ẩn (spec §5, §6.6).
 * `identity` không biết gì về đồ cũ, chỉ phát sự kiện.
 * Spring: gần với @TransactionalEventListener(AFTER_COMMIT). Đường đi: outbox → đây → ResaleModerationService.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { z } from 'zod';
import { ResaleModerationService } from '../service/resale-moderation.service';

const locked = z.object({ userId: z.uuid() });

@Injectable()
export class AccountLockedListener {
  constructor(private readonly moderation: ResaleModerationService) {}

  @OnEvent('identity.user_locked', { suppressErrors: false })
  async onLocked(payload: unknown): Promise<void> {
    await this.moderation.hideListingsOfLockedAccount(locked.parse(payload).userId);
  }
}
