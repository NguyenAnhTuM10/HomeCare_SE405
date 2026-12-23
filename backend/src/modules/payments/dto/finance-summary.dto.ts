/**
 * HC-130: DTO dùng hợp đồng chung để lọc khoảng trước khi tổng hợp báo cáo.
 */
import { financeSummaryQuerySchema, paymentMismatchQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class FinanceSummaryQueryDto extends createZodDto(financeSummaryQuerySchema) {}

// HC-128: danh sách sai lệch chỉ nhận giới hạn đã kiểm tra.
export class PaymentMismatchQueryDto extends createZodDto(paymentMismatchQuerySchema) {}
