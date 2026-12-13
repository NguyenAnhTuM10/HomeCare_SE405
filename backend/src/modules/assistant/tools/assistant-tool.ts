import type { z } from 'zod';
import type { AssistantCard } from '@homecare/shared';
import type { AiSchema } from '../client/ai-provider.port';

export interface ToolContext {
  /** Taken from the verified token, never from what the model sends */
  userId: string;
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
