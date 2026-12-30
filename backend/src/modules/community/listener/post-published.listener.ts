/** Listener: chuyển sự kiện bài mới thành một job có id theo bài. */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { COMMUNITY_POST_PUBLISHED_EVENT } from '@homecare/shared';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { POST_FANOUT_JOB } from '../processor/post-fanout.job';

@Injectable()
export class PostPublishedListener {
  constructor(@InjectQueue(POST_FANOUT_JOB.queueName) private readonly queue: Queue) {}

  // [GoF: Observer / ConcreteObserver] Nghe bài mới và đẩy việc nặng sang hàng đợi, vì handler chạy trong
  // transaction của relay nên không được gửi hàng trăm tin ở đây.
  @OnEvent(COMMUNITY_POST_PUBLISHED_EVENT, { suppressErrors: false })
  async schedule(payload: unknown) {
    const data = POST_FANOUT_JOB.schema.parse(payload);
    await enqueue(this.queue, POST_FANOUT_JOB, data, {
      jobId: jobIdOf(POST_FANOUT_JOB.name, data.postId),
    });
  }
}
