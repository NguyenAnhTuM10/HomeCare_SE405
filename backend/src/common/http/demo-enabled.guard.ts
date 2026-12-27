/**
 * Chỉ mở route khi bật DEMO_TOOLS (staging, máy dev). Tắt thì trả 404 như không có route.
 * Là guard nên chặn trước cả interceptor phát lại kết quả cũ theo Idempotency-Key.
 */
import { Injectable, type CanActivate } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { AppException } from './app.exception';

@Injectable()
export class DemoEnabledGuard implements CanActivate {
  constructor(private readonly config: AppConfig) {}

  canActivate() {
    if (!this.config.get('DEMO_TOOLS')) throw AppException.notFound();
    return true;
  }
}
