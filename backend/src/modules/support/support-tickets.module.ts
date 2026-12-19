import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { RealtimeEmitterModule } from '../realtime';
import { SupportTicketRepository } from './repository/support-ticket.repository';
import { SupportBotSwitch } from './service/support-bot.switch';
import { SupportTicketService } from './service/support-ticket.service';

/**
 * Support tickets (HC-59) without HTTP: safe in both process roles, so the bot (HC-95) can call
 * SupportTicketService from its outbox handler in the worker. Events go out through Redis.
 */
@Module({
  imports: [BookingModule, RealtimeEmitterModule],
  providers: [SupportTicketRepository, SupportTicketService, SupportBotSwitch],
  exports: [SupportTicketService, SupportBotSwitch],
})
export class SupportTicketsModule {}
