import {
  confirmManualRefundSchema,
  createRefundSchema,
  releaseManualRefundSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateRefundDto extends createZodDto(createRefundSchema) {}

// HC-127: xác nhận khoản hoàn đã chuyển khoản ngoài cổng.
export class ConfirmManualRefundDto extends createZodDto(confirmManualRefundSchema) {}

// HC-127: bỏ nhận mở lại đường qua cổng, nên bắt buộc lưu lý do từ body strict.
export class ReleaseManualRefundDto extends createZodDto(releaseManualRefundSchema) {}
