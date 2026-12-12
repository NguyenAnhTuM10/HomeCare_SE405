/**
 * Port to the language model (HC-53). The agent only knows these provider-neutral types, so the model vendor can
 * change without touching the loop, the tools or the stored history. `GeminiClient` is the real adapter.
 */

/** Injection token of the active provider: `@Inject(AI_PROVIDER) provider: AiProvider` */
export const AI_PROVIDER = Symbol('AI_PROVIDER');

/**
 * One piece of a conversation turn. `meta` is opaque data of the provider (for Gemini the raw part, with its
 * thought signature) and must be sent back exactly as received, so it is stored with the turn and never read here.
 */
export type AiPart =
  | { kind: 'text'; text: string; meta?: unknown }
  | {
      kind: 'tool_call';
      callId: string;
      name: string;
      args: Record<string, unknown>;
      meta?: unknown;
    }
  | {
      kind: 'tool_result';
      callId: string;
      name: string;
      result: Record<string, unknown>;
      meta?: unknown;
    };

/** `tool` carries the results of the calls the model made in the previous `model` content */
export interface AiContent {
  role: 'user' | 'model' | 'tool';
  parts: AiPart[];
}

/** The subset of JSON Schema that tool parameters use */
export interface AiSchema {
  type: 'object' | 'string' | 'array' | 'integer' | 'number' | 'boolean';
  description?: string;
  enum?: string[];
  items?: AiSchema;
  properties?: Record<string, AiSchema>;
  required?: string[];
}

export interface AiToolDeclaration {
  name: string;
  description: string;
  parameters: AiSchema;
}

export interface AiRequest {
  system: string;
  contents: AiContent[];
  tools: AiToolDeclaration[];
  /** Upper bound for this one call; the provider must give up after it */
  timeoutMs: number;
}

export interface AiProvider {
  /** The parts of the model's next turn. Throws `AppException` ASSISTANT_NOT_CONFIGURED / ASSISTANT_UNAVAILABLE */
  generate(request: AiRequest): Promise<AiPart[]>;
}
