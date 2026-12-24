/**
 * E2E HC-126: Jest đọc metadata của controller qua Nest Discovery.
 * ADR-0003 chỉ cho phép callback công khai khi đã khai báo trong danh sách kiểm kê.
 */
// E2E kiểm kê quyền HTTP, gồm quyền đọc trạng thái thu tiền HC-105.
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryModule, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { UserRole } from '@homecare/shared';
import { AppModule } from '../src/app.module';
import { IS_AUTHENTICATED_KEY } from '../src/common/http/authenticated.decorator';
import { IS_PUBLIC_KEY } from '../src/common/http/public.decorator';
import { ROLES_KEY } from '../src/modules/identity/decorators/roles.decorator';

/**
 * Test e2e "kiểm kê route": quét mọi controller và đảm bảo mỗi route khai báo đúng một mức truy cập
 * (@Public / @Authenticated / @Roles) và mọi route @Public đều nằm trong PUBLIC_ROUTES. Là lưới an toàn
 * thứ hai cho RolesGuard (PR vá bảo mật fix/route-access-and-idempotency): lỗi bị bắt ở CI, không đợi tới runtime.
 */

/**
 * Explicit allowlist of anonymous HTTP routes.
 * Adding a new `@Public()` route requires updating this list so reviewers see it explicitly.
 *
 * Tiếng Việt: PUBLIC_ROUTES là "danh sách trắng" các API không cần đăng nhập. Thêm route @Public mới mà
 * quên sửa danh sách này thì test đỏ. Cố ý bắt dev sửa file này để người review nhìn thấy ngay một cửa
 * công khai mới được mở (tránh vô tình lộ API).
 */
export const PUBLIC_ROUTES: readonly string[] = [
  'GET /health/live',
  'GET /health/ready',
  'GET /metrics',
  'POST /auth/register',
  'POST /auth/login',
  'POST /auth/refresh',
  // HC-22: quên/đặt lại mật khẩu — người dùng chưa đăng nhập được nên phải @Public.
  'POST /auth/forgot-password',
  'POST /auth/reset-password',
  // HC-36: sandbox gọi server-to-server, PaymentProvider kiểm chữ ký HMAC theo ADR-0003.
  'GET /payments/vnpay/ipn',
  'GET /payments/vnpay/return',
  // Người muốn làm KTV chưa có tài khoản; giới hạn 5 đơn mỗi giờ mỗi IP, phản hồi không tiết lộ ai đã có tài khoản.
  'POST /technician-applications',
  // Thẻ <video> không gửi được token nên đường dẫn mang chữ ký HMAC, hết hạn sau một giờ và chỉ cấp cho người đọc được bài.
  'GET /community/video-media/:id/:asset',
];

interface RouteInventoryRow {
  route: string;
  controller: string;
  handler: string;
  declaration: string;
  isPublic: boolean;
  declarationCount: number;
}

function normalizePaths(raw: string | string[] | undefined): string[] {
  if (!raw) return [''];
  return Array.isArray(raw) ? raw : [raw];
}

function joinRoutePath(ctrlPath: string, methodPath: string): string {
  const parts = [ctrlPath, methodPath]
    .map((segment) => segment.replace(/^\/+|\/+$/g, ''))
    .filter((segment) => segment.length > 0 && segment !== '/');
  return `/${parts.join('/')}`;
}

function formatRouteTable(rows: RouteInventoryRow[]): string {
  const routeWidth = Math.max('Route'.length, ...rows.map((r) => r.route.length));
  const ctrlWidth = Math.max(
    'Controller'.length,
    ...rows.map((r) => `${r.controller}.${r.handler}`.length),
  );
  const declWidth = Math.max('Access'.length, ...rows.map((r) => r.declaration.length));

  const header = `${'Route'.padEnd(routeWidth)} | ${'Controller'.padEnd(ctrlWidth)} | ${'Access'.padEnd(declWidth)}`;
  const divider = `${'-'.repeat(routeWidth)}-+-${'-'.repeat(ctrlWidth)}-+-${'-'.repeat(declWidth)}`;
  const body = rows.map(
    (r) =>
      `${r.route.padEnd(routeWidth)} | ${`${r.controller}.${r.handler}`.padEnd(ctrlWidth)} | ${r.declaration.padEnd(declWidth)}`,
  );
  return [header, divider, ...body].join('\n');
}

describe('Route access inventory', () => {
  let rows: RouteInventoryRow[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, DiscoveryModule],
    }).compile();

    try {
      const discovery = moduleRef.get(DiscoveryService);
      const scanner = moduleRef.get(MetadataScanner);
      const reflector = moduleRef.get(Reflector);

      const discovered: RouteInventoryRow[] = [];

      for (const wrapper of discovery.getControllers()) {
        const metatype = wrapper.metatype;
        const instance = wrapper.instance as object | undefined;
        if (!metatype || !instance) continue;

        const prototype = Object.getPrototypeOf(instance) as Record<string, unknown>;
        const ctrlPaths = normalizePaths(
          reflector.get<string | string[] | undefined>(PATH_METADATA, metatype),
        );

        for (const methodName of scanner.getAllMethodNames(prototype)) {
          const handler = prototype[methodName];
          if (typeof handler !== 'function') continue;

          const methodCode = reflector.get<RequestMethod | undefined>(METHOD_METADATA, handler);
          if (typeof methodCode !== 'number') continue;

          const httpMethod = RequestMethod[methodCode] ?? String(methodCode);
          const methodPaths = normalizePaths(
            reflector.get<string | string[] | undefined>(PATH_METADATA, handler),
          );

          const targets = [handler, metatype];
          const isPublic = reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets) === true;
          const isAuthenticated =
            reflector.getAllAndOverride<boolean>(IS_AUTHENTICATED_KEY, targets) === true;
          const rawRoles = reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets);
          const roles = Array.isArray(rawRoles) && rawRoles.length > 0 ? rawRoles : undefined;

          const declarationCount =
            Number(isPublic) + Number(isAuthenticated) + Number(Boolean(roles));

          const parts: string[] = [];
          if (isPublic) parts.push('@Public()');
          if (isAuthenticated) parts.push('@Authenticated()');
          if (roles) parts.push(`@Roles(${roles.join(', ')})`);
          const declaration =
            parts.length === 0
              ? 'MISSING'
              : parts.length === 1
                ? parts[0]!
                : `CONFLICT(${parts.join(' + ')})`;

          for (const cp of ctrlPaths) {
            for (const mp of methodPaths) {
              discovered.push({
                route: `${httpMethod} ${joinRoutePath(cp, mp)}`,
                controller: metatype.name,
                handler: methodName,
                declaration,
                isPublic,
                declarationCount,
              });
            }
          }
        }
      }

      rows = discovered.sort((a, b) => a.route.localeCompare(b.route));
    } finally {
      await moduleRef.close();
    }
  });

  // Ca chính: route thiếu/thừa khai báo, hoặc @Public chưa nằm trong allowlist -> fail kèm bảng route để dễ sửa.
  it('requires every HTTP route to declare exactly one access level and allowlists all @Public routes', () => {
    expect(rows.length).toBeGreaterThan(0);

    const invalidDeclarations = rows.filter((r) => r.declarationCount !== 1);
    const unallowlistedPublic = rows.filter((r) => r.isPublic && !PUBLIC_ROUTES.includes(r.route));

    if (invalidDeclarations.length > 0 || unallowlistedPublic.length > 0) {
      const problems: string[] = [];
      if (invalidDeclarations.length > 0) {
        problems.push(
          `Routes without exactly one access declaration:\n${invalidDeclarations
            .map((r) => `  - ${r.route} (${r.controller}.${r.handler}) -> ${r.declaration}`)
            .join('\n')}`,
        );
      }
      if (unallowlistedPublic.length > 0) {
        problems.push(
          `@Public() routes missing from PUBLIC_ROUTES allowlist:\n${unallowlistedPublic
            .map((r) => `  - ${r.route} (${r.controller}.${r.handler})`)
            .join('\n')}`,
        );
      }

      throw new Error(
        `${problems.join('\n\n')}\n\nRoute access inventory:\n${formatRouteTable(rows)}`,
      );
    }
  });

  // HC-105: chỉ KTV được đọc trạng thái thu tiền từ endpoint collection.
  it('restricts the collection route to technicians', () => {
    expect(
      rows.find(({ route }) => route === 'GET /payments/bookings/:bookingId/collection'),
    ).toMatchObject({ declaration: '@Roles(TECHNICIAN)' });
  });

  // HC-105: kiểm kê riêng hai vai trò PAY-6 để route không vô tình mở rộng quyền truy cập.
  it('exposes only technician collection under the cash payment routes', () => {
    expect(rows.filter(({ route }) => route.startsWith('POST /payments/cash/'))).toMatchObject([
      { route: 'POST /payments/cash/collected', declaration: '@Roles(TECHNICIAN)' },
    ]);
  });

  // HC-57: chỉ KTV đọc sổ của mình và chỉ khách được gửi xác nhận hài lòng.
  it('assigns the earnings routes to their respective roles', () => {
    expect(rows.filter(({ route }) => route.includes(' /payments/earnings/'))).toMatchObject([
      { route: 'GET /payments/earnings/me', declaration: '@Roles(TECHNICIAN)' },
      { route: 'POST /payments/earnings/confirm-satisfaction', declaration: '@Roles(CUSTOMER)' },
    ]);
  });
});
