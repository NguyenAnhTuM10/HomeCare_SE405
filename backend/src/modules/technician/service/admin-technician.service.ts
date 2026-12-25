import { Injectable } from '@nestjs/common';
import type {
  AdminTechnicianView,
  AdminTechniciansQuery,
  CreateTechnicianInput,
  UpdateTechnicianInput,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import type { RequestMeta } from '../../../common/http/request-meta';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import {
  TechnicianAccountAdminService,
  TechnicianCodeConflictError,
  type AuthenticatedUser,
  type TechnicianAccountRow,
} from '../../identity';

export interface AdminTechnicianPage {
  items: AdminTechnicianView[];
  page: number;
  pageSize: number;
  total: number;
}

const MAX_CODE_ATTEMPTS = 5;

/**
 * HC-42: admin tạo tài khoản KTV (mã TECH, kỹ năng, khu vực), xem hai trạng thái riêng và sửa
 * năng lực. Identity tạo `users`; module này tạo `technician_profiles` trong cùng transaction.
 */
@Injectable()
export class AdminTechnicianService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: TechnicianAccountAdminService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async create(
    actor: AuthenticatedUser,
    input: CreateTechnicianInput,
    meta: RequestMeta,
  ): Promise<AdminTechnicianView> {
    const passwordHash = await this.accounts.hashPassword(input.password);

    return this.withCodeRetry(async (tx) => {
      const view = await this.createInTransaction(tx, {
        fullName: input.fullName,
        email: input.email ?? null,
        phone: input.phone ?? null,
        skills: input.skills,
        serviceAreas: input.serviceAreas,
        experienceYears: input.experienceYears,
        passwordHash,
      });
      await this.audit.record(
        {
          action: 'admin.technician_created',
          entityType: 'user',
          entityId: view.id,
          actorId: actor.id,
          actorRole: actor.role,
          ip: meta.ip,
          metadata: {
            technicianCode: view.technicianCode,
            skills: input.skills,
            serviceAreas: input.serviceAreas,
            experienceYears: input.experienceYears,
          },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'technician.created',
        aggregateType: 'technician_profile',
        aggregateId: view.id,
        payload: {
          technicianId: view.id,
          technicianCode: view.technicianCode,
          skills: input.skills,
          serviceAreas: input.serviceAreas,
        },
      });
      return view;
    });
  }

  /** Spec đơn KTV §2: tạo tài khoản và hồ sơ trong transaction do luồng gọi quản lý. */
  async createInTransaction(
    tx: DbClient,
    input: Pick<
      CreateTechnicianInput,
      'fullName' | 'skills' | 'serviceAreas' | 'experienceYears'
    > & {
      email: string | null;
      phone: string | null;
      passwordHash: string;
    },
  ): Promise<AdminTechnicianView> {
    const account = await this.accounts.createAccount(tx, {
      fullName: input.fullName,
      email: input.email,
      phone: input.phone,
      passwordHash: input.passwordHash,
    });
    const profile = await tx.technicianProfile.create({
      data: {
        userId: account.id,
        skills: input.skills,
        serviceAreas: input.serviceAreas,
        experienceYears: input.experienceYears,
      },
      select: profileSelect,
    });
    return toView(account, profile, false);
  }

  /** Postgres hủy transaction khi trùng mã TECH. Mỗi lần thử mở transaction mới. */
  async withCodeRetry<T>(work: (tx: DbClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
      try {
        return await this.prisma.$transaction(work);
      } catch (error) {
        // Trùng mã TECH giữa hai request đồng thời: thử lại để lấy mã kế tiếp.
        // Hết lượt thử thì ra khỏi vòng lặp và báo 409 bên dưới, không để lỗi nội bộ thành 500.
        if (!(error instanceof TechnicianCodeConflictError)) throw error;
      }
    }
    throw AppException.conflict(
      'TECHNICIAN_IDENTIFIER_TAKEN',
      'Không sinh được mã kỹ thuật viên, vui lòng thử lại',
    );
  }

  async update(
    actor: AuthenticatedUser,
    technicianId: string,
    input: UpdateTechnicianInput,
    meta: RequestMeta,
  ): Promise<AdminTechnicianView> {
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.technicianProfile.findUnique({
        where: { userId: technicianId },
        select: { userId: true },
      });
      if (!existing) throw AppException.notFound('Không tìm thấy kỹ thuật viên');
      const profile = await tx.technicianProfile.update({
        where: { userId: technicianId },
        data: {
          skills: input.skills,
          serviceAreas: input.serviceAreas,
          experienceYears: input.experienceYears,
        },
        select: profileSelect,
      });
      await this.audit.record(
        {
          action: 'admin.technician_updated',
          entityType: 'technician_profile',
          entityId: technicianId,
          actorId: actor.id,
          actorRole: actor.role,
          ip: meta.ip,
          metadata: {
            reason: input.reason,
            skills: input.skills,
            serviceAreas: input.serviceAreas,
            experienceYears: input.experienceYears,
          },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'technician.updated',
        aggregateType: 'technician_profile',
        aggregateId: technicianId,
        payload: {
          technicianId,
          skills: input.skills,
          serviceAreas: input.serviceAreas,
          experienceYears: input.experienceYears,
        },
      });
      return profile;
    });

    const accounts = await this.accounts.listTechnicianAccounts({
      ids: [technicianId],
      page: 1,
      pageSize: 1,
    });
    const account = accounts.items[0];
    if (!account) throw AppException.notFound('Không tìm thấy kỹ thuật viên');
    return toView(account, result, account.loginLocked);
  }

  async list(query: AdminTechniciansQuery): Promise<AdminTechnicianPage> {
    let ids: string[] | undefined;
    if (query.dispatchSuspended !== undefined) {
      const rows = await this.prisma.technicianProfile.findMany({
        where: { dispatchSuspended: query.dispatchSuspended },
        select: { userId: true },
      });
      ids = rows.map((row) => row.userId);
      if (ids.length === 0) {
        return { items: [], page: query.page, pageSize: query.pageSize, total: 0 };
      }
    }

    const accounts = await this.accounts.listTechnicianAccounts({
      status: query.status,
      q: query.q,
      ids,
      page: query.page,
      pageSize: query.pageSize,
    });
    if (accounts.items.length === 0) {
      return { items: [], page: query.page, pageSize: query.pageSize, total: accounts.total };
    }
    const profiles = await this.prisma.technicianProfile.findMany({
      where: { userId: { in: accounts.items.map((account) => account.id) } },
      select: { userId: true, ...profileSelect },
    });
    const byUser = new Map(profiles.map((profile) => [profile.userId, profile]));
    const items = accounts.items.flatMap((account) => {
      const profile = byUser.get(account.id);
      return profile ? [toView(account, profile, account.loginLocked)] : [];
    });
    return { items, page: query.page, pageSize: query.pageSize, total: accounts.total };
  }
}

const profileSelect = {
  skills: true,
  serviceAreas: true,
  experienceYears: true,
  rating: true,
  completedJobs: true,
  isOnline: true,
  dispatchSuspended: true,
} as const;

interface ProfileFields {
  skills: AdminTechnicianView['skills'];
  serviceAreas: string[];
  experienceYears: number;
  rating: number;
  completedJobs: number;
  isOnline: boolean;
  dispatchSuspended: boolean;
}

function toView(
  account: TechnicianAccountRow,
  profile: ProfileFields,
  loginLocked: boolean,
): AdminTechnicianView {
  return {
    id: account.id,
    fullName: account.fullName,
    email: account.email,
    phone: account.phone,
    technicianCode: account.technicianCode,
    status: account.status,
    loginLocked,
    dispatchSuspended: profile.dispatchSuspended,
    isOnline: profile.isOnline,
    skills: profile.skills,
    serviceAreas: profile.serviceAreas,
    experienceYears: profile.experienceYears,
    rating: profile.rating,
    completedJobs: profile.completedJobs,
    lastLoginAt: account.lastLoginAt ? account.lastLoginAt.toISOString() : null,
    createdAt: account.createdAt.toISOString(),
  };
}
