/**
 * Registry (sổ đăng ký) ghi nhớ mọi `Queue`/`Worker` mà process này đã mở, để đóng gọn khi tắt app
 * (HC-86, PR #38). `QueueModule` gọi `trackQueue`, `WorkerHost` gọi `trackWorker`.
 */
import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import type { Queue, Worker } from 'bullmq';
import { QUEUE_CONNECTION, type QueueConnection } from './queue.constants';

/**
 * Tracks every Queue/Worker this process opened so they are closed in the right order on
 * shutdown (workers first, so in-flight jobs finish; then queues; the shared connection last).
 */
@Injectable()
// Registry pattern: một nơi duy nhất biết tài nguyên nào đang mở, nên biết cách dọn dẹp tất cả.
export class QueueRegistry implements OnApplicationShutdown {
  private readonly logger = new Logger(QueueRegistry.name);
  private readonly queues: Queue[] = [];
  private readonly workers: Worker[] = [];

  constructor(@Inject(QUEUE_CONNECTION) private readonly connection: QueueConnection) {}

  trackQueue(queue: Queue): Queue {
    this.queues.push(queue);
    return queue;
  }

  trackWorker(worker: Worker): Worker {
    this.workers.push(worker);
    return worker;
  }

  async onApplicationShutdown(): Promise<void> {
    // Thứ tự tắt quan trọng, phải đi từ "người dùng connection" tới connection:
    // 1) Worker trước: `close()` chờ job đang chạy xong rồi mới dừng, không cắt ngang công việc.
    await Promise.all(this.workers.map((w) => w.close().catch((err) => this.warn(err))));
    // 2) Queue sau: đóng khi không còn ai thêm/lấy job. `waitUntilReady` tránh lỗi khi queue vừa tạo
    //    còn đang kết nối.
    await Promise.all(
      this.queues.map((q) =>
        q
          .waitUntilReady()
          .then(() => q.close())
          .catch((err) => this.warn(err)),
      ),
    );
    // 3) Connection chung đóng CUỐI CÙNG; đóng sớm thì Worker/Queue ở trên mất đường nói chuyện Redis.
    //    `quit` đóng nhẹ nhàng, nếu lỗi mới `disconnect` cưỡng bức.
    await this.connection.quit().catch(() => this.connection.disconnect());
  }

  // Một tài nguyên đóng lỗi chỉ log cảnh báo, không chặn việc đóng các tài nguyên còn lại.
  private warn(err: unknown): void {
    this.logger.warn({ err }, 'Failed to close a queue resource');
  }
}
