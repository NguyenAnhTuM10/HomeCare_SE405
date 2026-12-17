/**
 * Module wiring của support (owner: gói 3). Có chat khách–thợ theo booking (HC-45) và khiếu nại (HC-63);
 * ticket hỗ trợ đến với HC-59. Chỉ chạy ở role `api`. Export ChatService (cho tiêu chí vi phạm liên hệ).
 * Listener tiền mặt lệch của HC-63 nằm ở SupportWorkerModule vì sự kiện Outbox chỉ phát ở tiến trình worker.
 */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { BookingModule } from '../booking';
import { PaymentsModule } from '../payments';
import { RealtimeModule } from '../realtime';
import { ChatContactModule } from './chat-contact.module';
import { AdminDisputeController } from './controller/admin-dispute.controller';
import { ChatController } from './controller/chat.controller';
import { DisputeController } from './controller/dispute.controller';
import { DisputeRepository } from './repository/dispute.repository';
import { ChatService } from './service/chat.service';
import { DisputeAdminService } from './service/dispute-admin.service';
import { DisputeOpenerService } from './service/dispute-opener.service';
import { DisputeService } from './service/dispute.service';

@Module({
  // PaymentsModule xuất RefundService cho DisputeAdminService (hoàn tiền khi giải quyết khiếu nại).
  imports: [BookingModule, RealtimeModule, ChatContactModule, StorageModule, PaymentsModule],
  controllers: [ChatController, DisputeController, AdminDisputeController],
  providers: [
    ChatService,
    DisputeRepository,
    DisputeOpenerService,
    DisputeService,
    DisputeAdminService,
  ],
  exports: [ChatService],
})
export class SupportModule {}
