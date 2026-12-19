/**
 * Module wiring of the AI assistant (owner: package 3, HC-53). Only runs in the `api` role.
 * Reads the catalog, the customer's addresses and bookings, and technician availability through their public
 * `index.ts`; it owns two tables (`assistant_conversations`, `assistant_messages`) and nothing else touches them.
 * It never writes to another module: a booking draft is only a card until the customer confirms it in the app.
 * The model is behind the `AI_PROVIDER` port: swap `GeminiClient` to change vendor.
 * HC-95: turns the support bot on (`SupportBotActivator`); the bot itself runs in the worker (`AssistantWorkerModule`).
 */
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { ProfileModule } from '../profile';
import { SupportTicketsModule } from '../support';
import { TechnicianModule } from '../technician';
import { AI_PROVIDER } from './client/ai-provider.port';
import { GeminiClient } from './client/gemini.client';
import { AssistantController } from './controller/assistant.controller';
import { AssistantRepository } from './repository/assistant.repository';
import { AgentRunner } from './service/agent.runner';
import { AssistantLimiter } from './service/assistant-limiter.service';
import { AssistantService } from './service/assistant.service';
import { SupportBotActivator } from './service/support-bot.activator';
import { AssistantToolRegistry } from './tools/assistant-tool.registry';
import { CreateBookingDraftTool } from './tools/create-booking-draft.tool';
import { GetAvailabilityTool } from './tools/get-availability.tool';
import { GetMyAddressesTool } from './tools/get-my-addresses.tool';
import { GetMyBookingsTool } from './tools/get-my-bookings.tool';
import { GetQuoteTool } from './tools/get-quote.tool';
import { GetServiceOptionsTool } from './tools/get-service-options.tool';
import { SearchServicesTool } from './tools/search-services.tool';

@Module({
  imports: [CatalogModule, BookingModule, ProfileModule, TechnicianModule, SupportTicketsModule],
  controllers: [AssistantController],
  providers: [
    { provide: AI_PROVIDER, useClass: GeminiClient },
    AssistantRepository,
    AssistantLimiter,
    SearchServicesTool,
    GetServiceOptionsTool,
    GetQuoteTool,
    GetMyAddressesTool,
    GetAvailabilityTool,
    CreateBookingDraftTool,
    GetMyBookingsTool,
    AssistantToolRegistry,
    AgentRunner,
    AssistantService,
    SupportBotActivator,
  ],
})
export class AssistantModule {}
