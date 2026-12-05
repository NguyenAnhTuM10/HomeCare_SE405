/**
 * Layer dto của catalog (HC-17, PR #37): lớp DTO cho query của GET /services.
 * Không tự viết luật: schema zod nằm ở `packages/shared` (nguồn duy nhất cho server và app), `createZodDto` chỉ
 * bọc nó để ValidationPipe toàn cục kiểm tra; sai thì trả 400 VALIDATION_FAILED.
 */
import { listServicesQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class ListServicesQueryDto extends createZodDto(listServicesQuerySchema) {}
