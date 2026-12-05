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
  providers: [DemoPingProcessor],
})
export class QueueDemoModule {}
