/** Mapper của API admin theo spec đơn KTV §3, giữ riêng các cột nội bộ. Chỉ admin đọc nên không che số (số chứng chỉ phải đọc được). */
import type { ApplicationSkill, TechnicianApplication } from '@homecare/shared';
import type { Prisma } from '../../../generated/prisma/client';

export function toApplication(
  row: Prisma.TechnicianApplicationGetPayload<object>,
): TechnicianApplication {
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    phone: row.phone,
    skills: row.skills.filter((skill): skill is ApplicationSkill => skill !== 'INSPECTION'),
    serviceAreas: row.serviceAreas,
    experienceYears: row.experienceYears,
    certificates: row.certificates,
    introduction: row.introduction,
    status: row.status,
    rejectReason: row.rejectReason,
    technicianCode: row.technicianCode,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}
