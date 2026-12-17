import { Injectable } from '@nestjs/common';
import type { UserRole } from '@homecare/shared';
import { AuditService } from '../../common/audit/audit.service';
import { AppException } from '../../common/http/app.exception';
import { OutboxService } from '../../common/outbox/outbox.service';
import { PrismaService } from '../../common/prisma/prisma.service';

/** Thông tin tài khoản mà module profile được đọc/ghi qua index của identity (CLAUDE.md quy tắc 1). */
export interface AccountContact {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  updatedAt: Date;
}

const accountSelect = {
  id: true,
  fullName: true,
  phone: true,
  email: true,
  updatedAt: true,
} as const;

/**
 * HC-21: identity giữ bảng `users` nên profile không tự truy vấn. Màn hồ sơ chỉ được đổi tên và số điện thoại;
 * email đổi qua luồng xác minh riêng nên không nhận ở đây.
 */
@Injectable()
export class IdentityAccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async getAccount(userId: string): Promise<AccountContact> {
    const account = await this.prisma.user.findUnique({
      where: { id: userId },
      select: accountSelect,
    });
    if (!account) throw AppException.notFound('Không tìm thấy tài khoản');
    return account;
  }

  /** Đổi tên/SĐT: kiểm tra trùng số, cập nhật, audit và outbox trong một transaction. */
  async updateAccount(
    userId: string,
    input: { fullName: string; phone: string | null },
    actorRole: UserRole,
  ): Promise<AccountContact> {
    if (input.phone) {
      const taken = await this.prisma.user.findFirst({
        where: { phone: input.phone, id: { not: userId } },
        select: { id: true },
      });
      if (taken) throw this.phoneTaken();
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const account = await tx.user.update({
          where: { id: userId },
          data: { fullName: input.fullName, phone: input.phone },
          select: accountSelect,
        });
        await this.audit.record(
          {
            action: 'profile.updated',
            entityType: 'user',
            entityId: userId,
            actorId: userId,
            actorRole,
            metadata: { fullName: input.fullName, phone: input.phone },
          },
          tx,
        );
        await this.outbox.enqueue(tx, {
          type: 'identity.profile_updated',
          aggregateType: 'user',
          aggregateId: userId,
          payload: { userId, fullName: input.fullName, phone: input.phone },
        });
        return account;
      });
    } catch (error) {
      // Hai request cùng đổi về một số điện thoại: unique index thắng, lỗi còn lại nhận 409 thay vì 500.
      if (isUniquePhoneViolation(error)) throw this.phoneTaken();
      throw error;
    }
  }

  private phoneTaken() {
    return AppException.conflict(
      'PROFILE_PHONE_TAKEN',
      'Số điện thoại đã được tài khoản khác sử dụng',
    );
  }
}

function isUniquePhoneViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, meta } = error as { code?: unknown; meta?: { target?: unknown } };
  if (code !== 'P2002') return false;
  const target = meta?.target;
  if (Array.isArray(target)) return target.includes('phone');
  return typeof target === 'string' ? target.includes('phone') : true;
}
