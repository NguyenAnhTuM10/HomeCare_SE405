/** Nghiệp vụ nộp và quyết định đơn KTV theo spec đơn KTV §2. */
import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  SubmitTechnicianApplicationInput,
  TechnicianApplication,
  TechnicianApplicationPage,
  TechnicianApplicationReceived,
  TechnicianApplicationsQuery,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import type { RequestMeta } from '../../../common/http/request-meta';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { TechnicianAccountAdminService, type AuthenticatedUser } from '../../identity';
import { toApplication } from '../mapper/technician-application.mapper';
import { TechnicianApplicationRepository } from '../repository/technician-application.repository';
import { AdminTechnicianService } from './admin-technician.service';

type Decision = { status: 'APPROVED' } | { status: 'REJECTED'; reason: string };

@Injectable()
export class TechnicianApplicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly applications: TechnicianApplicationRepository,
    private readonly accounts: TechnicianAccountAdminService,
    private readonly technicians: AdminTechnicianService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async submit(input: SubmitTechnicianApplicationInput): Promise<TechnicianApplicationReceived> {
    // Phản hồi giống nhau cho cả định danh đã có tài khoản và đơn chờ bị bỏ qua.
    if (!(await this.accounts.identifierExists({ email: input.email, phone: input.phone }))) {
      await this.applications.submit(input);
    }
    return { received: true };
  }

  async list(query: TechnicianApplicationsQuery): Promise<TechnicianApplicationPage> {
    const [rows, total] = await this.applications.list(query);
    return { items: rows.map(toApplication), total, page: query.page, pageSize: query.pageSize };
  }

  async approve(
    actor: AuthenticatedUser,
    id: string,
    meta: RequestMeta,
  ): Promise<TechnicianApplication> {
    // Băm trước khi giữ khóa DB và dùng lại hash nếu phải cấp lại mã TECH.
    const passwordHash = await this.accounts.hashPassword(randomBytes(32).toString('base64url'));
    return this.technicians.withCodeRetry(async (tx) => {
      const application = await this.claim(actor, id, { status: 'APPROVED' }, tx);
      const account = await this.technicians.createInTransaction(tx, {
        ...application,
        passwordHash,
      });
      const updated = await this.applications.assignTechnician(
        id,
        account.id,
        account.technicianCode,
        tx,
      );
      await this.recordDecision(actor, id, 'APPROVED', meta, tx);
      return toApplication(updated);
    });
  }

  reject(
    actor: AuthenticatedUser,
    id: string,
    reason: string,
    meta: RequestMeta,
  ): Promise<TechnicianApplication> {
    return this.prisma.$transaction(async (tx) => {
      const application = await this.claim(actor, id, { status: 'REJECTED', reason }, tx);
      await this.recordDecision(actor, id, 'REJECTED', meta, tx);
      return toApplication(application);
    });
  }

  private async claim(actor: AuthenticatedUser, id: string, decision: Decision, tx: DbClient) {
    // Khóa hàng bằng cập nhật có điều kiện để chỉ một quyết định thắng khi thao tác đồng thời.
    const { count } = await this.applications.decide(
      id,
      {
        status: decision.status,
        decidedBy: actor.id,
        decidedAt: new Date(),
        rejectReason: decision.status === 'REJECTED' ? decision.reason : null,
      },
      tx,
    );
    const application = await this.applications.find(id, tx);
    if (!application) throw AppException.notFound('Không tìm thấy đơn đăng ký');
    if (count === 0) {
      throw AppException.conflict('TECHNICIAN_APPLICATION_DECIDED', 'Đơn đăng ký đã được xử lý');
    }
    return application;
  }

  private async recordDecision(
    actor: AuthenticatedUser,
    id: string,
    status: Decision['status'],
    meta: RequestMeta,
    tx: DbClient,
  ) {
    await this.audit.record(
      {
        action:
          status === 'APPROVED'
            ? 'admin.technician_application_approved'
            : 'admin.technician_application_rejected',
        entityType: 'technician_application',
        entityId: id,
        actorId: actor.id,
        actorRole: actor.role,
        ip: meta.ip,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'technician.application_decided',
      aggregateType: 'technician_application',
      aggregateId: id,
      payload: { applicationId: id },
    });
  }
}
