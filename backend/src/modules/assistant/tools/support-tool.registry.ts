import { Injectable } from '@nestjs/common';
import type { AiToolDeclaration } from '../client/ai-provider.port';
import type { AgentToolSet, AssistantTool } from './assistant-tool';
import { GetMyBookingsTool } from './get-my-bookings.tool';
import { HandoffToStaffTool } from './handoff-to-staff.tool';
import { SearchPoliciesTool } from './search-policies.tool';

/**
 * Tools of the "Hỗ trợ" entry (HC-95): the customer's own bookings, the policy search (RAG) and the handoff to staff.
 */
@Injectable()
export class SupportToolRegistry implements AgentToolSet {
  private readonly tools: ReadonlyMap<string, AssistantTool>;

  constructor(
    getMyBookings: GetMyBookingsTool,
    searchPolicies: SearchPoliciesTool,
    handoffToStaff: HandoffToStaffTool,
  ) {
    this.tools = new Map(
      [getMyBookings, searchPolicies, handoffToStaff].map(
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
