/** Kho đơn KTV: ghi đơn chờ và khóa quyết định theo spec đơn KTV §2. */
import { Injectable } from '@nestjs/common';
import type {
  SubmitTechnicianApplicationInput,
  TechnicianApplicationsQuery,
} from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { applicationDecisionSource } from '../domain/technician-application.state';

@Injectable()
export class TechnicianApplicationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async submit(input: SubmitTechnicianApplicationInput): Promise<void> {
    // Hai chỉ mục duy nhất một phần loại đơn trùng email hoặc SĐT đang chờ.
    await this.prisma.technicianApplication.createMany({ data: input, skipDuplicates: true });
  }

  list({ status, page, pageSize }: TechnicianApplicationsQuery) {
    const where = { status };
    return this.prisma.$transaction([
      this.prisma.technicianApplication.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.technicianApplication.count({ where }),
    ]);
  }

  find(id: string, tx: DbClient = this.prisma) {
    return tx.technicianApplication.findUnique({ where: { id } });
  }

  decide(
    id: string,
    data: {
      status: keyof typeof applicationDecisionSource;
      decidedBy: string;
      decidedAt: Date;
      rejectReason: string | null;
    },
    tx: DbClient,
  ) {
    return tx.technicianApplication.updateMany({
      where: { id, status: applicationDecisionSource[data.status] },
      data,
    });
  }

  assignTechnician(id: string, technicianId: string, technicianCode: string, tx: DbClient) {
    return tx.technicianApplication.update({
      where: { id },
      data: { technicianId, technicianCode },
    });
  }
}
