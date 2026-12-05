/**
 * Controller của module ví dụ (HC-86, PR #38): endpoint admin để đẩy một job `demo.ping` vào queue,
 * dùng để kiểm tra stack nhiều replica. Luồng: controller -> `enqueue` -> Redis -> worker.
 * Controller không xử lý job, chỉ trả 202 + jobId.
 */
import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Queue } from 'bullmq';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { enqueue, InjectQueue, jobIdOf } from '../../infra/queue';
import { CurrentUser, Roles, type AuthenticatedUser } from '../identity';
import { DEMO_PING, DEMO_QUEUE } from './demo-ping.job';

const demoPingRequestSchema = z
  .object({
    /** Idempotency key: the same key enqueues one job, however many times it is posted. */
    // Regex không cho ':' nên `jobIdOf` không ném lỗi 500 vì khóa client gửi lên.
    key: z.string().regex(/^[\w-]{1,64}$/),
    message: z.string().min(1).max(200).default('ping'),
  })
  .strict();

class DemoPingRequestDto extends createZodDto(demoPingRequestSchema) {}

@ApiTags('admin')
@ApiBearerAuth()
// Chỉ ADMIN: đây là công cụ vận hành/kiểm thử hạ tầng, khách hàng không được đẩy job vào hệ thống
// (nếu mở ra, người dùng thường có thể làm đầy queue). Thiếu token -> 401, sai role -> 403.
@Roles('ADMIN')
@Controller('admin/queue')
export class QueueDemoController {
  constructor(@InjectQueue(DEMO_QUEUE) private readonly queue: Queue) {}

  /** Enqueues a `demo.ping`; only the worker process runs it. Used to verify the stack (see docs/specs/queue.md). */
  @Post('demo-ping')
  // 202 Accepted (không phải 200/201): việc CHƯA xong, chỉ mới được nhận vào hàng đợi.
  @HttpCode(HttpStatus.ACCEPTED)
  async ping(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: DemoPingRequestDto,
  ): Promise<{ jobId: string }> {
    // `requestedBy` lấy từ token (@CurrentUser), không từ body: client không được tự khai danh tính.
    // `jobId` dựng từ `key` do client chọn: gửi lại cùng key chỉ tạo đúng một job (idempotent).
    const jobId = await enqueue(
      this.queue,
      DEMO_PING,
      { message: dto.message, requestedBy: actor.id },
      { jobId: jobIdOf(DEMO_PING.name, dto.key) },
    );
    return { jobId };
  }
}
