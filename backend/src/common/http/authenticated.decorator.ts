/**
 * Decorator (đánh dấu metadata) cho RolesGuard đọc: route chỉ cần ĐĂNG NHẬP, không cần vai trò cụ thể.
 * Thuộc common/http (shared kernel). PR vá bảo mật (fix/route-access-and-idempotency).
 * Trước đây route không khai báo gì mặc nhiên "ai đăng nhập cũng vào được"; giờ phải nói rõ bằng
 * decorator này để deny-by-default không chặn nhầm.
 */
import { SetMetadata } from '@nestjs/common';

export const IS_AUTHENTICATED_KEY = 'homecare:isAuthenticated';

/**
 * Marks an HTTP route or controller as accessible to any authenticated user regardless of role.
 * Every HTTP route must declare exactly one of `@Public()`, `@Authenticated()`, or `@Roles(...)`.
 */
export const Authenticated = () => SetMetadata(IS_AUTHENTICATED_KEY, true);
