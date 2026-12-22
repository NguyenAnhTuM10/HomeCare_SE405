/**
 * HC-69: hợp đồng đọc nhật ký kiểm toán cho admin. Chỉ đọc; audit là append-only.
 */
import { z } from 'zod';

export const auditLogQuerySchema = z
  .object({
    action: z.string().trim().min(1).max(100).optional(),
    actorId: z.uuid().optional(),
    entityType: z.string().trim().min(1).max(60).optional(),
    entityId: z.string().trim().min(1).max(100).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict()
  .refine(
    ({ from, to }) => !from || !to || Date.parse(to) > Date.parse(from),
    { path: ['to'], message: 'Mốc kết thúc phải sau mốc bắt đầu' },
  );
export type AuditLogQuery = z.output<typeof auditLogQuerySchema>;

export interface AdminAuditLogItem {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  ip: string | null;
  metadata: unknown;
  createdAt: string;
}

export interface AdminAuditLogFacets {
  actions: string[];
  entityTypes: string[];
}

export interface AdminAuditLogPage {
  items: AdminAuditLogItem[];
  page: number;
  pageSize: number;
  total: number;
  facets: AdminAuditLogFacets;
}
