import { createServer } from 'node:http';
import {
  Injectable,
  Module,
  type OnApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { metricsRegistry } from './common/metrics/metrics';
import { CoreModule } from './common/core.module';
import { OutboxRelay } from './common/outbox/outbox.relay';
import { AssistantWorkerModule } from './modules/assistant';
import { CommunityPostWorkerModule, CommunityVideoWorkerModule } from './modules/community';
import { NotificationsWorkerModule } from './modules/notifications';
import { PaymentsWorkerModule } from './modules/payments';
import { PeopleWorkerModule } from './modules/people';
import { ProfileWorkerModule } from './modules/profile';
import { QueueDemoModule } from './modules/queue-demo';
import { SupportWorkerModule } from './modules/support';
import { OrdersWorkerModule } from './modules/orders';
import { ResaleWorkerModule } from './modules/resale';
import { RecommendationWorkerModule } from './modules/recommendation';
import { TechnicianModule } from './modules/technician';
import { QueueModule } from './infra/queue';
import { BookingModule } from './modules/booking';
import { DispatchHandler, DispatchProcessor, DISPATCH_QUEUE } from './modules/dispatch';

// Keep business controllers in imported modules inaccessible on the scrape port.
@Injectable()
class WorkerMetrics implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    metricsRegistry.metrics().then(
      (body) => res.writeHead(200, { 'Content-Type': metricsRegistry.contentType }).end(body),
      () => res.writeHead(500).end(),
    );
  });

  onApplicationBootstrap() {
    this.server.listen(9101);
  }

  onApplicationShutdown() {
    this.server.close();
  }
}

/**
 * Root module for the `worker` role: internal metrics only, outside the load balancer.
 * Runs the outbox relay, the notification dispatcher and the BullMQ processors (payment expiry,
 * dispatch offer timeouts, maintenance reminders: import the owning module here, see docs/specs/queue.md).
 * HC-36: PaymentsWorkerModule nghe Outbox để lên lịch và xử lý job hết hạn.
 */
@Module({
  // Each module that owns processors is imported here; the WorkerHost (CoreModule) starts them.
  // Process worker phải import module nào có processor thì job của module đó mới được xử lý.
  imports: [
    CoreModule,
    BookingModule,
    QueueModule.registerQueue({ name: DISPATCH_QUEUE }),
    QueueDemoModule,
    TechnicianModule,
    NotificationsWorkerModule,
    PaymentsWorkerModule,
    // HC-70: job tạo nhắc bảo trì định kỳ theo chu kỳ thiết bị.
    ProfileWorkerModule,
    // HC-95: support bot (outbox listener + queue processor)
    AssistantWorkerModule,
    // HC-119: khiếu nại REDO -> ca làm lại (outbox listener)
    SupportWorkerModule,
    ResaleWorkerModule,
    // Chợ: hết hạn giữ hàng, hết hạn báo lỗi, vận đơn giả lập, hoàn tiền, báo socket.
    OrdersWorkerModule,
    CommunityVideoWorkerModule,
    // Bài mới hiện công khai thì báo người theo dõi.
    CommunityPostWorkerModule,
    // Đổi họ tên thì bỏ tên đã nhớ ở Redis.
    PeopleWorkerModule,
    // HC-48: gợi ý chủ động (push + in-app) mỗi ngày
    RecommendationWorkerModule,
  ],
  providers: [WorkerMetrics, OutboxRelay, DispatchHandler, DispatchProcessor],
})
export class WorkerModule {}
