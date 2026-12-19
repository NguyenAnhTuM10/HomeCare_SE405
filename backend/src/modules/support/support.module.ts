/**
 * Module wiring của support (owner: gói 3): chat khách–thợ theo booking (HC-45) và ticket hỗ trợ
 * (HC-59). Chỉ chạy ở role `api`. Module khác dùng ChatService, SupportTicketService qua index.ts,
 * không đụng bảng của support.
 */
import { Module, OnModuleInit } from '@nestjs/common';
import { BookingModule } from '../booking';
import { RealtimeModule, RoomAccessRegistry } from '../realtime';
import { ChatContactModule } from './chat-contact.module';
import { ChatController } from './controller/chat.controller';
import { SupportTicketController } from './controller/support-ticket.controller';
import { ChatService } from './service/chat.service';
import { SupportTicketService } from './service/support-ticket.service';
import { SupportTicketsModule } from './support-tickets.module';

@Module({
  imports: [BookingModule, RealtimeModule, ChatContactModule, SupportTicketsModule],
  controllers: [ChatController, SupportTicketController],
  providers: [ChatService],
  exports: [ChatService, SupportTicketsModule],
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
