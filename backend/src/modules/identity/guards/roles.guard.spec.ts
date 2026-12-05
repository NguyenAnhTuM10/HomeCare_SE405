import { Logger, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { Authenticated } from '../../../common/http/authenticated.decorator';
import { Public } from '../../../common/http/public.decorator';
import { Roles } from '../decorators/roles.decorator';
import { RolesGuard } from './roles.guard';

// Unit test RolesGuard: deny-by-default (thiếu/mâu thuẫn khai báo -> 403 + log), @Public, @Authenticated, @Roles.

function contextFor(
  user: { id: string; role: UserRole; sessionId: string } | undefined,
): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);

  afterEach(() => jest.restoreAllMocks());

  // Route không khai báo gì phải bị từ chối (trước đây được cho qua): lỗi ca "quên decorator".
  it('rejects a route that declares no access metadata with 403', () => {
    const logSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    try {
      guard.canActivate(contextFor({ id: 'u1', role: 'CUSTOMER', sessionId: 's' }));
      fail('expected FORBIDDEN');
    } catch (err) {
      expect(err).toBeInstanceOf(AppException);
      expect((err as AppException).getStatus()).toBe(403);
      expect((err as AppException).code).toBe('FORBIDDEN');
    }
    expect(logSpy).toHaveBeenCalled();
  });

  it('allows a user whose role is listed', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
    expect(guard.canActivate(contextFor({ id: 'u1', role: 'ADMIN', sessionId: 's' }))).toBe(true);
  });

  it('rejects a customer on an admin route with 403', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
    try {
      guard.canActivate(contextFor({ id: 'u1', role: 'CUSTOMER', sessionId: 's' }));
      fail('expected FORBIDDEN');
    } catch (err) {
      expect(err).toBeInstanceOf(AppException);
      expect((err as AppException).getStatus()).toBe(403);
    }
  });

  it('rejects an anonymous request with 401', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
    expect(() => guard.canActivate(contextFor(undefined))).toThrow(AppException);
  });

  // Nhóm dưới dùng decorator thật (không mock Reflector) để chắc rằng metadata thực sự được guard đọc đúng.
  describe('with real route decorators', () => {
    class SampleController {
      @Public()
      publicRoute() {}

      @Authenticated()
      authenticatedRoute() {}

      @Roles('CUSTOMER', 'ADMIN')
      rolesRoute() {}

      undeclaredRoute() {}

      @Public()
      @Roles('ADMIN')
      conflictingPublicAndRoles() {}

      @Public()
      @Authenticated()
      conflictingPublicAndAuthenticated() {}

      @Authenticated()
      @Roles('TECHNICIAN')
      conflictingAuthenticatedAndRoles() {}

      @Roles()
      emptyRolesRoute() {}
    }

    @Roles('ADMIN')
    class AdminController {
      @Public()
      classRolesMethodPublic() {}
    }

    const decoratedContext = (
      cls: new () => object,
      methodName: string,
      user: { id: string; role: UserRole; sessionId: string } | undefined,
    ): ExecutionContext =>
      ({
        getType: () => 'http',
        getHandler: () => (cls.prototype as Record<string, unknown>)[methodName],
        getClass: () => cls,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as unknown as ExecutionContext;

    it('allows @Public() routes even without a user', () => {
      expect(guard.canActivate(decoratedContext(SampleController, 'publicRoute', undefined))).toBe(
        true,
      );
    });

    it.each(['CUSTOMER', 'TECHNICIAN', 'ADMIN'] as const)(
      'allows @Authenticated() route for role %s',
      (role) => {
        expect(
          guard.canActivate(
            decoratedContext(SampleController, 'authenticatedRoute', {
              id: 'u1',
              role,
              sessionId: 's1',
            }),
          ),
        ).toBe(true);
      },
    );

    // Chưa đăng nhập vào route cần đăng nhập -> 401 (khác 403: chưa biết bạn là ai).
    it('rejects @Authenticated() route without a user with 401', () => {
      try {
        guard.canActivate(decoratedContext(SampleController, 'authenticatedRoute', undefined));
        fail('expected UNAUTHENTICATED');
      } catch (err) {
        expect(err).toBeInstanceOf(AppException);
        expect((err as AppException).getStatus()).toBe(401);
        expect((err as AppException).code).toBe('UNAUTHENTICATED');
      }
    });

    it('allows @Roles(...) for matching role and refuses others with 403', () => {
      expect(
        guard.canActivate(
          decoratedContext(SampleController, 'rolesRoute', {
            id: 'u1',
            role: 'CUSTOMER',
            sessionId: 's1',
          }),
        ),
      ).toBe(true);
      expect(() =>
        guard.canActivate(
          decoratedContext(SampleController, 'rolesRoute', {
            id: 'u2',
            role: 'TECHNICIAN',
            sessionId: 's2',
          }),
        ),
      ).toThrow(AppException);
    });

    // Cả 5 ca cấu hình sai (không khai báo, 3 kiểu mâu thuẫn, @Roles rỗng) đều phải 403 và ghi log lỗi.
    it.each([
      'undeclaredRoute',
      'conflictingPublicAndRoles',
      'conflictingPublicAndAuthenticated',
      'conflictingAuthenticatedAndRoles',
      'emptyRolesRoute',
    ])('refuses misconfigured route %s with 403 and logs error', (methodName) => {
      const logSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      try {
        guard.canActivate(
          decoratedContext(SampleController, methodName, {
            id: 'u1',
            role: 'ADMIN',
            sessionId: 's1',
          }),
        );
        fail('expected FORBIDDEN');
      } catch (err) {
        expect(err).toBeInstanceOf(AppException);
        expect((err as AppException).getStatus()).toBe(403);
        expect((err as AppException).code).toBe('FORBIDDEN');
      }
      expect(logSpy).toHaveBeenCalled();
    });

    // @Roles ở class + @Public ở method cũng tính là mâu thuẫn (metadata gộp từ cả hai cấp) -> 403.
    it('refuses class @Roles combined with method @Public with 403', () => {
      const logSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      expect(() =>
        guard.canActivate(decoratedContext(AdminController, 'classRolesMethodPublic', undefined)),
      ).toThrow(AppException);
      expect(logSpy).toHaveBeenCalled();
    });

    it('ignores non-http contexts', () => {
      const wsCtx = { getType: () => 'ws' } as unknown as ExecutionContext;
      expect(guard.canActivate(wsCtx)).toBe(true);
    });
  });
});
