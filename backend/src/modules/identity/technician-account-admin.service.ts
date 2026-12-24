import { Injectable } from '@nestjs/common';
import type { UserStatus } from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';
import type { DbClient } from '../../common/prisma/prisma.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { LoginThrottleService } from './login-throttle.service';
import { PasswordService } from './password.service';

/** HC-42: tài khoản KTV do admin tạo. Identity sở hữu `users`; technician sở hữu hồ sơ. */
export interface TechnicianAccountRow {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  technicianCode: string;
  status: UserStatus;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface AdminTechnicianAccount extends TechnicianAccountRow {
  loginLocked: boolean;
}

export interface ListTechnicianAccountsQuery {
  status?: UserStatus;
  q?: string;
  /** Khi có: chỉ trả các tài khoản nằm trong danh sách này (dùng lọc theo hồ sơ KTV). */
  ids?: string[];
  page: number;
  pageSize: number;
}

const accountSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  technicianCode: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

const CODE_PREFIX = 'TECH-';

@Injectable()
export class TechnicianAccountAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly loginThrottle: LoginThrottleService,
  ) {}

  hashPassword(password: string): Promise<string> {
    return this.passwords.hash(password);
  }

  /** Spec đơn KTV §2: kiểm định danh trên tất cả vai trò, qua Identity. */
  async identifierExists(
    input: { email: string | null; phone: string | null },
    tx: DbClient = this.prisma,
  ): Promise<boolean> {
    const clashes = [
      ...(input.email ? [{ email: input.email }] : []),
      ...(input.phone ? [{ phone: input.phone }] : []),
    ];
    if (clashes.length === 0) return false;
    return Boolean(await tx.user.findFirst({ where: { OR: clashes }, select: { id: true } }));
  }

  /**
   * Tạo User role TECHNICIAN với mã TECH kế tiếp trong transaction của caller, để hồ sơ KTV,
   * audit và outbox cùng commit (quy tắc 5).
   */
  async createAccount(
    tx: DbClient,
    input: {
      fullName: string;
      email: string | null;
      phone: string | null;
      passwordHash: string;
    },
  ): Promise<TechnicianAccountRow> {
    // ACC-6/TEC-5: email và SĐT của KTV không được dùng chung với bất kỳ tài khoản nào khác
    // (khách hàng, KTV khác hay admin). Unique index là chốt cuối khi hai request chạy song song.
    if (await this.identifierExists(input, tx)) throw identifierTaken();

    const technicianCode = await this.nextTechnicianCode(tx);
    try {
      const user = await tx.user.create({
        data: {
          fullName: input.fullName,
          email: input.email,
          phone: input.phone,
          passwordHash: input.passwordHash,
          role: 'TECHNICIAN',
          technicianCode,
        },
        select: { ...accountSelect, technicianCode: true },
      });
      return { ...user, technicianCode: user.technicianCode! };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const adapter = error.meta?.driverAdapterError as
          { cause?: { constraint?: { fields?: string[]; index?: string } } } | undefined;
        const constraint = adapter?.cause?.constraint;
        const target = error.meta?.target ?? constraint?.fields ?? constraint?.index;
        const text = Array.isArray(target) ? target.join(',') : String(target ?? '');
        // Hai admin tạo cùng lúc lấy trùng mã TECH: caller thử lại với mã kế tiếp.
        if (text.includes('technician_code') || text.includes('technicianCode')) {
          throw new TechnicianCodeConflictError();
        }
        throw identifierTaken();
      }
      throw error;
    }
  }

  async listTechnicianAccounts(
    query: ListTechnicianAccountsQuery,
  ): Promise<{ items: AdminTechnicianAccount[]; total: number }> {
    if (query.ids && query.ids.length === 0) return { items: [], total: 0 };
    const where: Prisma.UserWhereInput = {
      role: 'TECHNICIAN',
      status: query.status,
      ...(query.ids ? { id: { in: query.ids } } : {}),
      ...(query.q
        ? {
            OR: [
              { fullName: { contains: query.q, mode: 'insensitive' } },
              { email: { contains: query.q, mode: 'insensitive' } },
              { technicianCode: { contains: query.q, mode: 'insensitive' } },
              { phone: { contains: query.q } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: accountSelect,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    const lockStates = await Promise.all(
      rows.map((row) => this.loginThrottle.isLockedForUser(row)),
    );
    return {
      items: rows.map((row, index) => ({
        ...row,
        technicianCode: row.technicianCode!,
        loginLocked: lockStates[index] ?? false,
      })),
      total,
    };
  }

  /** Mã TECH kế tiếp dạng TECH-001, dựa trên mã lớn nhất hiện có. */
  private async nextTechnicianCode(tx: DbClient): Promise<string> {
    const rows = await tx.user.findMany({
      where: { technicianCode: { startsWith: CODE_PREFIX } },
      select: { technicianCode: true },
    });
    const max = rows.reduce((current, row) => {
      const value = Number.parseInt(row.technicianCode!.slice(CODE_PREFIX.length), 10);
      return Number.isFinite(value) && value > current ? value : current;
    }, 0);
    return `${CODE_PREFIX}${String(max + 1).padStart(3, '0')}`;
  }
}

/** Mã TECH vừa bị request khác lấy; tạo lại transaction sẽ sinh mã tiếp theo. */
export class TechnicianCodeConflictError extends Error {
  constructor() {
    super('Technician code conflict');
  }
}

function identifierTaken() {
  return AppException.conflict(
    'TECHNICIAN_IDENTIFIER_TAKEN',
    'Email hoặc số điện thoại đã thuộc một tài khoản khác. Mỗi người chỉ có một tài khoản (ACC-6).',
  );
}
