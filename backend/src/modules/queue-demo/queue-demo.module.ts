/**
 * Module ví dụ cho kernel queue (HC-86, PR #38), mẫu để HC-36/56/57/63/70 sao chép: đăng ký queue,
 * một controller (phía enqueue, role api) và một processor (phía xử lý, role worker).
 */
import { Module } from '@nestjs/common';
import { QueueModule } from '../../infra/queue';
import { DEMO_QUEUE } from './demo-ping.job';
import { DemoPingProcessor } from './demo-ping.processor';
import { QueueDemoController } from './queue-demo.controller';

/**
 * Reference for HC-36/56/57/63/70: one queue, one processor. The controller is the enqueue side
 * (API role); the worker host starts the processor only in the worker role.
 */
@Module({
  imports: [QueueModule.registerQueue({ name: DEMO_QUEUE })],
  controllers: [QueueDemoController],
  // Chỉ cần liệt kê processor ở đây: `WorkerHost` tự tìm thấy và chạy nó (chỉ ở role worker).
  providers: [DemoPingProcessor],
})
export class QueueDemoModule {}
