import { Injectable } from '@nestjs/common';
import type { AiToolDeclaration } from '../client/ai-provider.port';
import type { AgentToolSet, AssistantTool } from './assistant-tool';
import { GetMyBookingsTool } from './get-my-bookings.tool';
import { HandoffToStaffTool } from './handoff-to-staff.tool';

/**
 * Tools of the "Hỗ trợ" entry (HC-95): the customer's own bookings and the handoff to staff. Policy search
 * (`search_policies`, RAG) joins here later.
 */
@Injectable()
export class SupportToolRegistry implements AgentToolSet {
  private readonly tools: ReadonlyMap<string, AssistantTool>;

  constructor(getMyBookings: GetMyBookingsTool, handoffToStaff: HandoffToStaffTool) {
    this.tools = new Map(
      [getMyBookings, handoffToStaff].map((tool) => [tool.name, tool as AssistantTool] as const),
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
