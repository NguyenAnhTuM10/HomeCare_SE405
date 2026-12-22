import { Injectable } from '@nestjs/common';
import type { AdminAuditLogPage, AuditLogQuery } from '@homecare/shared';
import { UserDirectoryService } from '../../identity';
import { toAdminAuditLog } from '../mapper/audit-log.mapper';
import { AuditLogRepository } from '../repository/audit-log.repository';

@Injectable()
export class AuditLogService {
  constructor(
    private readonly logs: AuditLogRepository,
    private readonly directory: UserDirectoryService,
  ) {}

  async list(query: AuditLogQuery): Promise<AdminAuditLogPage> {
    const [[rows, total], facets] = await Promise.all([
      this.logs.findPage(query),
      this.logs.facets(),
    ]);
    const actorIds = [
      ...new Set(rows.map((row) => row.actorId).filter((id): id is string => Boolean(id))),
    ];
    const names = await this.directory.usersByIds(actorIds);
    return {
      items: rows.map((row) =>
        toAdminAuditLog(row, row.actorId ? (names.get(row.actorId) ?? null) : null),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total,
      facets,
    };
  }
}
