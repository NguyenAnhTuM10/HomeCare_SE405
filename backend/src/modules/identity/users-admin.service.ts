import { Injectable } from '@nestjs/common';
import type { UserRole, UserStatus } from '@homecare/shared';
import { AuditService } from '../../common/audit/audit.service';
import { AppException } from '../../common/http/app.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { OutboxService } from '../../common/outbox/outbox.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import type { AuthenticatedUser } from './identity.types';
import { LoginThrottleService } from './login-throttle.service';
import { TokenService } from './token.service';

export interface AdminUserView {
  id: string;
  email: string | null;
  phone: string | null;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  technicianCode: string | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  /** Temporarily locked by failed logins (Redis lockout), independent of `status`. */
  loginLocked: boolean;
}

export interface ClearLoginLockResult {
  userId: string;
  /** False when the account had no active lock to remove. */
  cleared: boolean;
  loginLocked: false;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

const adminUserSelect = {
  id: true,
  email: true,
  phone: true,
  fullName: true,
  role: true,
  status: true,
  technicianCode: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

@Injectable()
export class UsersAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly loginThrottle: LoginThrottleService,
  ) {}

  async list(query: {
    role?: UserRole;
    status?: UserStatus;
    q?: string;
    page: number;
    pageSize: number;
  }): Promise<Page<AdminUserView>> {
    const where: Prisma.UserWhereInput = {
      role: query.role,
      status: query.status,
      ...(query.q
        ? {
            OR: [
              { fullName: { contains: query.q, mode: 'insensitive' } },
              { email: { contains: query.q, mode: 'insensitive' } },
              { technicianCode: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: adminUserSelect,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    const lockStates = await Promise.all(
      items.map((user) => this.loginThrottle.isLockedForUser(user)),
    );
    return {
      items: items.map((user, index) => ({ ...user, loginLocked: lockStates[index] ?? false })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** Locking a user immediately kills all their sessions on every replica. */
  async setStatus(
    actor: AuthenticatedUser,
    userId: string,
    status: UserStatus,
    reason: string,
    meta: RequestMeta,
  ): Promise<AdminUserView> {
    if (actor.id === userId) {
      throw AppException.forbidden('Không thể tự thay đổi trạng thái tài khoản của chính mình');
    }
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, technicianCode: true },
    });
    if (!existing) throw AppException.notFound('Không tìm thấy người dùng');

    // Unlocking must also lift the temporary brute-force lock, otherwise the admin's "Mở khóa"
    // leaves the account answering 429 for another 15 minutes.
    const loginLockCleared =
      status === 'ACTIVE' ? await this.loginThrottle.clearForUser(existing) : false;

    const { user: updated, revokedSessionIds } = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: userId },
        data: { status },
        select: adminUserSelect,
      });
      await this.audit.record(
        {
          action: status === 'LOCKED' ? 'admin.user_locked' : 'admin.user_unlocked',
          entityType: 'user',
          entityId: userId,
          actorId: actor.id,
          actorRole: actor.role,
          ip: meta.ip,
          metadata: { reason, loginLockCleared },
        },
        tx,
      );
      // HC-22 pattern: killing the sessions commits with the lock, so a crash in between cannot
      // leave a locked account with live sessions.
      const revoked =
        status === 'LOCKED'
          ? await this.tokens.revokeAllSessionsInTx(tx, userId, 'account_locked')
          : [];
      // Spec resale §10: worker ẩn tin sau khi khóa tài khoản đã commit.
      if (status === 'LOCKED') {
        await this.outbox.enqueue(tx, {
          type: 'identity.user_locked',
          aggregateType: 'user',
          aggregateId: userId,
          payload: { userId },
        });
      }
      return { user, revokedSessionIds: revoked };
    });

    await this.tokens.publishSessionRevocations(revokedSessionIds, 'account_locked');
    return {
      ...updated,
      loginLocked: loginLockCleared ? false : await this.loginThrottle.isLockedForUser(existing),
    };
  }

  /**
   * "Gỡ khóa tạm": removes the failed-login lock of an ACTIVE account. The counters live in Redis,
   * so they are cleared first and the admin action is then recorded (audit + outbox) atomically.
   */
  async clearLoginLock(
    actor: AuthenticatedUser,
    userId: string,
    reason: string,
    meta: RequestMeta,
  ): Promise<ClearLoginLockResult> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, technicianCode: true },
    });
    if (!user) throw AppException.notFound('Không tìm thấy người dùng');

    const cleared = await this.loginThrottle.clearForUser(user);

    await this.prisma.$transaction(async (tx) => {
      await this.audit.record(
        {
          action: 'admin.login_lock_cleared',
          entityType: 'user',
          entityId: user.id,
          actorId: actor.id,
          actorRole: actor.role,
          ip: meta.ip,
          metadata: { reason, cleared },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'identity.login_lock_cleared',
        aggregateType: 'user',
        aggregateId: user.id,
        payload: { userId: user.id, reason, cleared },
      });
    });

    return { userId: user.id, cleared, loginLocked: false };
  }
}
