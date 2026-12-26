/**
 * Module wiring của support (owner: gói 3): chat khách–thợ theo booking (HC-45), ticket hỗ trợ (HC-59)
 * và khiếu nại (HC-63). SupportModule chỉ chạy ở role `api`, SupportWorkerModule (HC-119, HC-124) chỉ ở `worker`.
 * Module khác dùng ChatService, SupportTicketService qua index.ts theo ranh giới module của dự án.
 */
import { Module, OnModuleInit } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { BookingModule } from '../booking';
import { PaymentsModule } from '../payments';
import { RealtimeModule, RoomAccessRegistry } from '../realtime';
import { ChatContactModule } from './chat-contact.module';
import { AdminDisputeController } from './controller/admin-dispute.controller';
import { ChatController } from './controller/chat.controller';
import { DisputeController } from './controller/dispute.controller';
import { SupportTicketController } from './controller/support-ticket.controller';
import { LowReviewListener } from './listener/low-review.listener';
import { RedoBookingListener } from './listener/redo-booking.listener';
import { DisputeRepository } from './repository/dispute.repository';
import { ChatService } from './service/chat.service';
import { DisputeAdminService } from './service/dispute-admin.service';
import { DisputeMetricsService } from './service/dispute-metrics.service';
import { DisputeOpenerService } from './service/dispute-opener.service';
import { DisputeService } from './service/dispute.service';
import { SupportTicketService } from './service/support-ticket.service';
import { SupportTicketsModule } from './support-tickets.module';

@Module({
  // PaymentsModule xuất RefundService cho DisputeAdminService (hoàn tiền khi giải quyết khiếu nại).
  imports: [
    BookingModule,
    RealtimeModule,
    ChatContactModule,
    SupportTicketsModule,
    StorageModule,
    PaymentsModule,
  ],
  controllers: [ChatController, SupportTicketController, DisputeController, AdminDisputeController],
  providers: [
    ChatService,
    DisputeRepository,
    DisputeOpenerService,
    DisputeService,
    DisputeAdminService,
    DisputeMetricsService,
  ],
  exports: [ChatService, SupportTicketsModule, DisputeMetricsService],
})
export class SupportModule implements OnModuleInit {
  constructor(
    private readonly rooms: RoomAccessRegistry,
    private readonly tickets: SupportTicketService,
  ) {}

  /** `ticket.watch`: customers join their own tickets' rooms, staff any ticket's */
  onModuleInit(): void {
    this.rooms.register('ticket', (user, ticketId) => this.tickets.canWatch(user, ticketId));
  }
}

// HC-119, HC-124: OutboxRelay chỉ phát sự kiện trong tiến trình worker nên listener phải nạp ở đây, không ở SupportModule.
@Module({
  imports: [BookingModule, SupportTicketsModule],
  providers: [RedoBookingListener, LowReviewListener],
})
export class SupportWorkerModule {}
