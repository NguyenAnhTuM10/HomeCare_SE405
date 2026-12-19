/**
 * MCP side of the assistant (owner: package 3, HC-75): the same booking chat tools served to an MCP client such as
 * Claude Desktop, by its own process (`src/mcp.ts`). No model, no controller, no queue: only the tools, their
 * registry and the identity module to verify the customer's login.
 */
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { IdentityModule } from '../identity';
import { ProfileModule } from '../profile';
import { TechnicianModule } from '../technician';
import { AssistantMcpService } from './service/assistant-mcp.service';
import { AssistantToolRegistry } from './tools/assistant-tool.registry';
import { CreateBookingDraftTool } from './tools/create-booking-draft.tool';
import { GetAvailabilityTool } from './tools/get-availability.tool';
import { GetMyAddressesTool } from './tools/get-my-addresses.tool';
import { GetMyBookingsTool } from './tools/get-my-bookings.tool';
import { GetQuoteTool } from './tools/get-quote.tool';
import { GetServiceOptionsTool } from './tools/get-service-options.tool';
import { SearchServicesTool } from './tools/search-services.tool';

@Module({
  imports: [CatalogModule, BookingModule, ProfileModule, TechnicianModule, IdentityModule],
  providers: [
    SearchServicesTool,
    GetServiceOptionsTool,
    GetQuoteTool,
    GetMyAddressesTool,
    GetAvailabilityTool,
    CreateBookingDraftTool,
    GetMyBookingsTool,
    AssistantToolRegistry,
    AssistantMcpService,
  ],
})
export class AssistantMcpModule {}
