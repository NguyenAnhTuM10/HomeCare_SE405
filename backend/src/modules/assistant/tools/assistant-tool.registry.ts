import { Injectable } from '@nestjs/common';
import type { AiToolDeclaration } from '../client/ai-provider.port';
import type { AssistantTool } from './assistant-tool';
import { GetMyBookingsTool } from './get-my-bookings.tool';
import { GetQuoteTool } from './get-quote.tool';
import { GetServiceOptionsTool } from './get-service-options.tool';
import { SearchServicesTool } from './search-services.tool';

/** Every tool the agent may call. A new tool is added here and nowhere else in the loop. */
@Injectable()
export class AssistantToolRegistry {
  private readonly tools: ReadonlyMap<string, AssistantTool>;

  constructor(
    searchServices: SearchServicesTool,
    getServiceOptions: GetServiceOptionsTool,
    getQuote: GetQuoteTool,
    getMyBookings: GetMyBookingsTool,
  ) {
    this.tools = new Map(
      [searchServices, getServiceOptions, getQuote, getMyBookings].map(
        (tool) => [tool.name, tool as AssistantTool] as const,
      ),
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
