import type { z } from 'zod';
import type { AssistantCard, SupportBotHandoffReason } from '@homecare/shared';
import type { AiSchema, AiToolDeclaration } from '../client/ai-provider.port';

/** The support ticket a turn answers (entry "Hỗ trợ", HC-95) */
export interface SupportToolContext {
  ticketId: string;
  /** Asks to hand the ticket to staff once the bot's reply is posted */
  requestHandoff(reason: SupportBotHandoffReason): void;
}

export interface ToolContext {
  /** Taken from the verified token (or the ticket's owner for support), never from what the model sends */
  userId: string;
  /** Only in a support turn */
  support?: SupportToolContext;
}

export interface ToolOutput {
  /** What the model sees. Keep it small: it is sent to the provider on every following call */
  result: Record<string, unknown>;
  /** What the app shows. Built here from data, so the model's wording can never change an amount or a status */
  card?: AssistantCard;
}

/**
 * A read-only capability of the agent (ADR-0010). `argsSchema` is the real check (`.strict()` like every input of the
 * API); `parameters` is only the description of the arguments the model gets, so both must list the same fields.
 */
export interface AssistantTool<Args = unknown> {
  readonly name: string;
  readonly description: string;
  readonly parameters: AiSchema;
  readonly argsSchema: z.ZodType<Args>;
  execute(context: ToolContext, args: Args): Promise<ToolOutput>;
}

/** The tools of one entry point of the agent */
export interface AgentToolSet {
  get(name: string): AssistantTool | undefined;
  declarations(): AiToolDeclaration[];
}
