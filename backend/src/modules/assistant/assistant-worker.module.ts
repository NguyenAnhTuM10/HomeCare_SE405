/**
 * Worker side of the assistant (owner: package 3, HC-95): the support bot. Listens to `support.message_created`
 * from the outbox, queues one job per customer message and answers it with the same agent as the booking chat
 * ("Hỗ trợ" entry). Talks to support only through `SupportTicketService` (docs/specs/support.md section 4.2).
 */
import { Module } from '@nestjs/common';
import { QueueModule } from '../../infra/queue';
import { BookingModule } from '../booking';
import { SupportTicketsModule } from '../support';
import { AI_PROVIDER } from './client/ai-provider.port';
import { GeminiClient } from './client/gemini.client';
import { SupportMessageListener } from './listener/support-message.listener';
import { SUPPORT_BOT_REPLY, SUPPORT_BOT_REPLY_ATTEMPTS } from './processor/support-bot-reply.job';
import { SupportBotReplyProcessor } from './processor/support-bot-reply.processor';
import { AgentRunner } from './service/agent.runner';
import { AssistantLimiter } from './service/assistant-limiter.service';
import { SupportBotService } from './service/support-bot.service';
import { GetMyBookingsTool } from './tools/get-my-bookings.tool';
import { HandoffToStaffTool } from './tools/handoff-to-staff.tool';
import { SupportToolRegistry } from './tools/support-tool.registry';

@Module({
  imports: [
    BookingModule,
    SupportTicketsModule,
    QueueModule.registerQueue({
      name: SUPPORT_BOT_REPLY.queueName,
      defaultJobOptions: { attempts: SUPPORT_BOT_REPLY_ATTEMPTS },
    }),
  ],
  providers: [
    { provide: AI_PROVIDER, useClass: GeminiClient },
    AssistantLimiter,
    GetMyBookingsTool,
    HandoffToStaffTool,
    SupportToolRegistry,
    AgentRunner,
    SupportBotService,
    SupportMessageListener,
    SupportBotReplyProcessor,
  ],
})
export class AssistantWorkerModule {}
