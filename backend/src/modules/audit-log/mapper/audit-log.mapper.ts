import type { AdminAuditLogItem } from '@homecare/shared';
import type { AuditLog } from '../../../generated/prisma/client';
import { redactMetadata } from '../domain/redact-metadata';

/** HC-69: mapper thuần, giữ lý do và chi tiết thay đổi, che thông tin cá nhân trong metadata. */
export function toAdminAuditLog(row: AuditLog, actorName: string | null): AdminAuditLogItem {
  return {
    id: row.id,
    actorId: row.actorId,
    actorRole: row.actorRole,
    actorName,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    ip: row.ip,
    metadata: redactMetadata(row.metadata ?? null),
    createdAt: row.createdAt.toISOString(),
  };
}
