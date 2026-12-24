/** Chuyển sự kiện tải video đã commit thành job có id ổn định. */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { VIDEO_JOB, VIDEO_UPLOADED, videoJobSchema } from '../processor/video.job';

@Injectable()
export class VideoListener {
  constructor(@InjectQueue(VIDEO_JOB.queueName) private readonly queue: Queue) {}

  @OnEvent(VIDEO_UPLOADED, { suppressErrors: false })
  async schedule(payload: unknown) {
    const data = videoJobSchema.parse(payload);
    await enqueue(this.queue, VIDEO_JOB, data, {
      jobId: jobIdOf(VIDEO_JOB.name, data.videoId),
      attempts: 4,
      backoff: { type: 'exponential', delay: 1000 },
    });
  }
}
