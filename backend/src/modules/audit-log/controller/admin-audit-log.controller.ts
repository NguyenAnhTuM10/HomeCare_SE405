/**
 * HC-69: admin xem và lọc audit log. Chỉ đọc, không có route sửa/xóa nhật ký.
 */
import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../identity';
import { ListAuditLogsQueryDto } from '../dto/list-audit-logs-query.dto';
import { AuditLogService } from '../service/audit-log.service';

@Roles('ADMIN')
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/audit-logs')
export class AdminAuditLogController {
  constructor(private readonly auditLogs: AuditLogService) {}

  @Get()
  list(@Query() query: ListAuditLogsQueryDto) {
    return this.auditLogs.list(query);
  }
}
