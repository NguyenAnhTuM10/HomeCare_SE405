/**
 * Module wiring của support (owner: gói 3). Hiện có chat khách–thợ theo booking (HC-45); ticket hỗ trợ
 * đến với HC-59. Chỉ chạy ở role `api`. Chỉ export ChatService: module khác không đụng bảng chat.
 */
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { RealtimeModule } from '../realtime';
import { ChatController } from './controller/chat.controller';
import { ChatMessageRepository } from './repository/chat-message.repository';
import { ChatService } from './service/chat.service';

@Module({
  imports: [BookingModule, RealtimeModule],
  controllers: [ChatController],
  providers: [ChatMessageRepository, ChatService],
  exports: [ChatService],
})
export class SupportModule {}
