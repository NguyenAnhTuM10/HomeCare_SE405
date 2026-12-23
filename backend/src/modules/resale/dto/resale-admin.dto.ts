/**
 * Layer DTO: nối schema shared của báo cáo và quản trị với pipe kiểm body, query (spec §7).
 */
import {
  adminResaleListingsQuerySchema,
  adminResaleReasonSchema,
  adminResaleReportsQuerySchema,
  adminResaleResolveSchema,
  adminResaleRestoreSchema,
  createResaleReportSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateResaleReportDto extends createZodDto(createResaleReportSchema) {}
export class AdminResaleListingsQueryDto extends createZodDto(adminResaleListingsQuerySchema) {}
export class AdminResaleReportsQueryDto extends createZodDto(adminResaleReportsQuerySchema) {}
export class AdminResaleReasonDto extends createZodDto(adminResaleReasonSchema) {}
export class AdminResaleRestoreDto extends createZodDto(adminResaleRestoreSchema) {}
export class AdminResaleResolveDto extends createZodDto(adminResaleResolveSchema) {}
