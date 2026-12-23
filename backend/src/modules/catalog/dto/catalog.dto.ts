/**
 * Layer dto của catalog (HC-17, PR #37): lớp DTO cho query của GET /services; HC-29 thêm body của POST /quotes.
 * Không tự viết luật: schema zod nằm ở `packages/shared` (nguồn duy nhất cho server và app), `createZodDto` chỉ
 * bọc nó để ValidationPipe toàn cục kiểm tra; sai thì trả 400 VALIDATION_FAILED.
 */
import {
  listServicesQuerySchema,
  quoteRequestSchema,
  repairOptionsQuerySchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class ListServicesQueryDto extends createZodDto(listServicesQuerySchema) {}
export class RepairOptionsQueryDto extends createZodDto(repairOptionsQuerySchema) {}

// [QUAN TRỌNG] Body báo giá dùng schema strict: gửi thêm total/price/discount... bị 400 VALIDATION_FAILED.
export class QuoteRequestDto extends createZodDto(quoteRequestSchema) {}
