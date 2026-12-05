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
    key: z.string().regex(/^[\w-]{1,64}$/),
    message: z.string().min(1).max(200).default('ping'),
  })
  .strict();

class DemoPingRequestDto extends createZodDto(demoPingRequestSchema) {}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/queue')
export class QueueDemoController {
  constructor(@InjectQueue(DEMO_QUEUE) private readonly queue: Queue) {}

  /** Enqueues a `demo.ping`; only the worker process runs it. Used to verify the stack (see docs/specs/queue.md). */
  @Post('demo-ping')
  @HttpCode(HttpStatus.ACCEPTED)
  async ping(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: DemoPingRequestDto,
  ): Promise<{ jobId: string }> {
    const jobId = await enqueue(
      this.queue,
      DEMO_PING,
      { message: dto.message, requestedBy: actor.id },
      { jobId: jobIdOf(DEMO_PING.name, dto.key) },
    );
    return { jobId };
  }
}
