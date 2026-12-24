/** Mapper của API admin theo spec đơn KTV §3, giữ riêng các cột nội bộ. */
import type { ApplicationSkill, TechnicianApplication } from '@homecare/shared';
import {
  findPhoneSpans,
  normalizeContactText,
  replaceMergedSpans,
} from '../../../common/text/phone-spans';
import type { Prisma } from '../../../generated/prisma/client';

export function toApplication(
  row: Prisma.TechnicianApplicationGetPayload<object>,
): TechnicianApplication {
  return {
    id: row.id,
    fullName: maskApplicationText(row.fullName),
    email: row.email,
    phone: row.phone,
    skills: row.skills.filter((skill): skill is ApplicationSkill => skill !== 'INSPECTION'),
    serviceAreas: row.serviceAreas.map(maskApplicationText),
    experienceYears: row.experienceYears,
    certificates: row.certificates === null ? null : maskApplicationText(row.certificates),
    introduction: row.introduction === null ? null : maskApplicationText(row.introduction),
    status: row.status,
    rejectReason: row.rejectReason === null ? null : maskApplicationText(row.rejectReason),
    technicianCode: row.technicianCode,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

export function maskApplicationText(input: string): string {
  const text = normalizeContactText(input);
  return replaceMergedSpans(text, findPhoneSpans(text, 'inspection'), '•••••');
}
