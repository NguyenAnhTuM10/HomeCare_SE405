import { Injectable } from '@nestjs/common';
import type { AiToolDeclaration } from '../client/ai-provider.port';
import type { AgentToolSet, AssistantTool } from './assistant-tool';
import { CreateBookingDraftTool } from './create-booking-draft.tool';
import { GetAvailabilityTool } from './get-availability.tool';
import { GetMyAddressesTool } from './get-my-addresses.tool';
import { GetMyBookingsTool } from './get-my-bookings.tool';
import { GetQuoteTool } from './get-quote.tool';
import { GetServiceOptionsTool } from './get-service-options.tool';
import { SearchServicesTool } from './search-services.tool';

/** Every tool of the booking chat entry. A new tool is added here and nowhere else in the loop. */
@Injectable()
export class AssistantToolRegistry implements AgentToolSet {
  private readonly tools: ReadonlyMap<string, AssistantTool>;

  constructor(
    searchServices: SearchServicesTool,
    getServiceOptions: GetServiceOptionsTool,
    getQuote: GetQuoteTool,
    getMyAddresses: GetMyAddressesTool,
    getAvailability: GetAvailabilityTool,
    createBookingDraft: CreateBookingDraftTool,
    getMyBookings: GetMyBookingsTool,
  ) {
    this.tools = new Map(
      [
        searchServices,
        getServiceOptions,
        getQuote,
        getMyAddresses,
        getAvailability,
        createBookingDraft,
        getMyBookings,
      ].map((tool) => [tool.name, tool as AssistantTool] as const),
    );
  }

  get(name: string): AssistantTool | undefined {
    return this.tools.get(name);
  }

  declarations(): AiToolDeclaration[] {
    return [...this.tools.values()].map(({ name, description, parameters }) => ({
      name,
      description,
      parameters,
    }));
  }
}
