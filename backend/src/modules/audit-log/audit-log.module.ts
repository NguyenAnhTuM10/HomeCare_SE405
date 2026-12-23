import { Module } from '@nestjs/common';
import { UserDirectoryModule } from '../identity';
import { AdminAuditLogController } from './controller/admin-audit-log.controller';
import { AuditLogRepository } from './repository/audit-log.repository';
import { AuditLogService } from './service/audit-log.service';

/** HC-69: API đọc audit log cho admin (chỉ nạp ở tiến trình API). */
@Module({
  imports: [UserDirectoryModule],
  controllers: [AdminAuditLogController],
  providers: [AuditLogRepository, AuditLogService],
})
export class AuditLogModule {}
