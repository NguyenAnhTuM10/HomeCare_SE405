import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../../common/config/app-config';
import { assistantNotConfigured, assistantUnavailable } from '../domain/assistant-errors';
import type {
  AiContent,
  AiPart,
  AiProvider,
  AiRequest,
  AiSchema,
  AiToolDeclaration,
} from './ai-provider.port';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/** A part of Gemini's wire format. Unknown fields (such as `thoughtSignature`) are kept as they come. */
type GeminiPart = {
  text?: string;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
} & Record<string, unknown>;

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  error?: { status?: string };
}

/**
 * Gemini over plain `fetch` (no SDK), `generateContent` with manual function calling.
 * [QUAN TRỌNG] Gemini 3 needs the parts the model returned (function calls, thought signatures) sent back exactly
 * as received, so every part keeps its raw form in `meta` and is replayed from there.
 * The key is read per call and only ever goes in a header: never in a URL, a log line or an error.
 */
@Injectable()
export class GeminiClient implements AiProvider {
  private readonly logger = new Logger(GeminiClient.name);

  constructor(private readonly config: AppConfig) {}

  async generate(request: AiRequest): Promise<AiPart[]> {
    const apiKey = this.config.get('AI_API_KEY');
    if (!apiKey) {
      throw assistantNotConfigured();
    }
    const model = this.config.get('AI_MODEL');

    let response: Response;
    try {
      response = await fetch(`${BASE_URL}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(toBody(request)),
        signal: AbortSignal.timeout(request.timeoutMs),
      });
    } catch (error) {
      this.logger.warn(`Gemini request failed: ${error instanceof Error ? error.name : 'unknown'}`);
      throw assistantUnavailable();
    }

    const body = (await response.json().catch(() => ({}))) as GeminiResponse;
    if (!response.ok) {
      // Only the status is logged: an error body may echo parts of the prompt. 429 and 5xx pass with time; any other
      // 4xx is a wrong key, model name or request shape and keeps failing until someone fixes it
      const message = `Gemini answered HTTP ${response.status} ${body.error?.status ?? ''}`.trim();
      if (response.status === 429 || response.status >= 500) this.logger.warn(message);
      else this.logger.error(message);
      throw assistantUnavailable();
    }

    // An answer with no parts (blocked prompt, empty reply) is still an answer: the agent decides what it means
    const candidate = body.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const finishReason = candidate?.finishReason;
    if (parts.length === 0 || (finishReason && finishReason !== 'STOP')) {
      this.logger.warn(
        `Gemini finished with ${finishReason ?? 'none'} and ${parts.length} parts (blockReason=${body.promptFeedback?.blockReason ?? 'none'})`,
      );
    }
    return parts.map(fromGeminiPart);
  }
}

function toBody(request: AiRequest): Record<string, unknown> {
  return {
    systemInstruction: { parts: [{ text: request.system }] },
    contents: toGeminiContents(request.contents),
    ...(request.tools.length > 0 && {
      tools: [{ functionDeclarations: request.tools.map(toDeclaration) }],
    }),
  };
}

/** A tool with no arguments is declared without `parameters`: Gemini refuses an OBJECT with no properties */
function toDeclaration(tool: AiToolDeclaration): Record<string, unknown> {
  const hasArguments = Object.keys(tool.parameters.properties ?? {}).length > 0;
  return {
    name: tool.name,
    description: tool.description,
    ...(hasArguments && { parameters: toGeminiSchema(tool.parameters) }),
  };
}

/** Gemini writes schema types in capitals */
function toGeminiSchema(schema: AiSchema): Record<string, unknown> {
  const { type, items, properties, ...rest } = schema;
  return {
    ...rest,
    type: type.toUpperCase(),
    ...(items && { items: toGeminiSchema(items) }),
    ...(properties && {
      properties: Object.fromEntries(
        Object.entries(properties).map(([name, value]) => [name, toGeminiSchema(value)]),
      ),
    }),
  };
}

function toGeminiContents(contents: AiContent[]): Array<{ role: string; parts: GeminiPart[] }> {
  // A result is answered with the id of its call only when Gemini gave the call one
  const callIds = new Map<string, string>();
  for (const part of contents.flatMap((content) => content.parts)) {
    const id = part.kind === 'tool_call' ? rawPart(part.meta)?.functionCall?.id : undefined;
    if (part.kind === 'tool_call' && id) callIds.set(part.callId, id);
  }

  return contents.map((content) => ({
    role: content.role === 'model' ? 'model' : 'user',
    parts: content.parts.map((part): GeminiPart => {
      const raw = rawPart(part.meta);
      if (raw) return raw;
      if (part.kind === 'text') return { text: part.text };
      if (part.kind === 'tool_call') {
        return { functionCall: { name: part.name, args: part.args } };
      }
      const id = callIds.get(part.callId);
      return { functionResponse: { ...(id && { id }), name: part.name, response: part.result } };
    }),
  }));
}

function rawPart(meta: unknown): GeminiPart | undefined {
  return meta && typeof meta === 'object' ? (meta as GeminiPart) : undefined;
}

let localCallCounter = 0;

function fromGeminiPart(part: GeminiPart): AiPart {
  if (part.functionCall) {
    const { id, name, args } = part.functionCall;
    return {
      kind: 'tool_call',
      callId: id ?? `call-${++localCallCounter}`,
      name,
      args: args ?? {},
      meta: part,
    };
  }
  // Text, and anything else such as a part holding only a thought signature (kept, with no text)
  return { kind: 'text', text: typeof part.text === 'string' ? part.text : '', meta: part };
}
