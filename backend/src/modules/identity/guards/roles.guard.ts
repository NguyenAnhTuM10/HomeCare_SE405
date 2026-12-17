import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@homecare/shared';
import type { Request } from 'express';
import { AppException } from '../../../common/http/app.exception';
import { IS_AUTHENTICATED_KEY } from '../../../common/http/authenticated.decorator';
import { IS_PUBLIC_KEY } from '../../../common/http/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';

/**
 * Global guard, runs after JwtAuthGuard. Enforces deny-by-default: every HTTP route must
 * declare exactly one of `@Public()`, `@Authenticated()`, or `@Roles(...)`.
 * Ownership checks ("is this booking yours?") still belong in the service layer.
 *
 * Tầng: Guard (chạy trước controller). Việc duy nhất: quyết định request có được vào route hay không.
 * PR vá bảo mật (fix/route-access-and-idempotency), không thuộc ticket HC-xx cụ thể (lead yêu cầu).
 * Luồng: ThrottlerGuard -> JwtAuthGuard (xác thực, gắn req.user) -> RolesGuard (phân quyền) -> controller.
 * Pattern: "deny by default" (mặc định từ chối): route quên khai báo quyền thì KHÔNG được mở.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // Guard này chỉ lo HTTP; WebSocket có cơ chế xác thực riêng ở module realtime.
    if (context.getType() !== 'http') return true;

    // Đọc metadata ở method trước, không có thì xuống class (getAllAndOverride):
    // cho phép đặt decorator một lần ở controller, method có thể ghi đè.
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets) === true;
    const isAuthenticated =
      this.reflector.getAllAndOverride<boolean>(IS_AUTHENTICATED_KEY, targets) === true;
    const rawRoles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets);
    const roles = Array.isArray(rawRoles) && rawRoles.length > 0 ? rawRoles : undefined;

    // Luật: mỗi route phải khai báo ĐÚNG MỘT trong @Public / @Authenticated / @Roles.
    // 0 khai báo = quên (dễ vô tình mở API); >1 = mâu thuẫn (vd @Public + @Roles, không rõ ý đồ).
    const declarationCount = Number(isPublic) + Number(isAuthenticated) + Number(Boolean(roles));
    if (declarationCount !== 1) {
      // Dùng log ERROR (không phải warn) vì đây là lỗi lập trình của dev, không phải lỗi người dùng:
      // phải nổi lên ở log/giám sát để sửa, và ghi rõ controller + handler để tìm ra route sai.
      this.logger.error(
        {
          controller: context.getClass().name,
          handler: context.getHandler().name,
          isPublic,
          isAuthenticated,
          roles,
        },
        declarationCount === 0
          ? 'Route is missing access declaration (@Public, @Authenticated, or @Roles)'
          : 'Route has conflicting access declarations (@Public, @Authenticated, @Roles)',
      );
      // Trả 403 (từ chối) thay vì cho qua: fail closed. Client không biết route bị cấu hình sai,
      // chi tiết chỉ nằm trong log nội bộ.
      throw AppException.forbidden();
    }

    // @Public bỏ qua JWT; IPN HC-36 xác thực riêng bằng HMAC theo ADR-0003.
    // PUBLIC_ROUTES trong test/route-access.e2e-spec.ts kiểm kê các route được mở.
    if (isPublic) return true;

    // Tới đây route cần đăng nhập: không có user (JwtAuthGuard không gắn được) -> 401.
    const { user } = context.switchToHttp().getRequest<Request>();
    if (!user) throw AppException.unauthenticated();

    // @Authenticated: chỉ cần đăng nhập, mọi vai trò đều được.
    if (isAuthenticated) return true;

    // @Roles: đã đăng nhập nhưng sai vai trò -> 403 (khác 401: biết bạn là ai nhưng không đủ quyền).
    if (!roles!.includes(user.role)) throw AppException.forbidden();
    return true;
  }
}
