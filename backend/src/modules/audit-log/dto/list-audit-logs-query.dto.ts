import { auditLogQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class ListAuditLogsQueryDto extends createZodDto(auditLogQuerySchema) {}
