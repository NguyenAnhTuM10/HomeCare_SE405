/**
 * HC-130: DTO dùng hợp đồng chung để lọc khoảng trước khi tổng hợp báo cáo.
 */
import { financeSummaryQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class FinanceSummaryQueryDto extends createZodDto(financeSummaryQuerySchema) {}
