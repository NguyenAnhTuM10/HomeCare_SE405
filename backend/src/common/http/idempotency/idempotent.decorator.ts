/**
 * Decorator đánh dấu route cần Idempotency-Key; IdempotencyInterceptor đọc `scope` từ metadata này.
 * Thuộc common/http (shared kernel). PR vá bảo mật (fix/route-access-and-idempotency).
 * `scope` là tên nghiệp vụ (vd 'booking:create') để cùng một key ở hai API khác nhau không đụng nhau.
 */
import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENCY_SCOPE_KEY = 'homecare:idempotencyScope';

/**
 * Requires an `Idempotency-Key` header on the route so client retries never duplicate
 * money-creating operations (e.g. `@Idempotent('booking:create')`).
 */
export const Idempotent = (scope: string): MethodDecorator => {
  if (!scope.trim()) {
    throw new Error('@Idempotent(scope) requires a non-empty scope');
  }
  return SetMetadata(IDEMPOTENCY_SCOPE_KEY, scope);
};
