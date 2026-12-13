/**
 * Module wiring của support (owner: gói 3). Hiện có chat khách–thợ theo booking (HC-45); ticket hỗ trợ
 * đến với HC-59. Chỉ chạy ở role `api`. Chỉ export ChatService: module khác không đụng bảng chat.
 */
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { RealtimeModule } from '../realtime';
import { ChatContactModule } from './chat-contact.module';
import { ChatController } from './controller/chat.controller';
import { ChatService } from './service/chat.service';

@Module({
  imports: [BookingModule, RealtimeModule, ChatContactModule],
  controllers: [ChatController],
  providers: [ChatService],
  exports: [ChatService],
})
export class SupportModule {}
