import type { AdminAuditLogItem } from '@homecare/shared';
import type { AuditLog } from '../../../generated/prisma/client';

/** HC-69: mapper thuần, metadata giữ nguyên JSON để admin đọc được lý do khóa tài khoản. */
export function toAdminAuditLog(
  row: AuditLog,
  actorName: string | null,
): AdminAuditLogItem {
  return {
    id: row.id,
    actorId: row.actorId,
    actorRole: row.actorRole,
    actorName,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    ip: row.ip,
    metadata: row.metadata ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
