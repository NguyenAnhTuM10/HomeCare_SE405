import { Inject, Injectable } from '@nestjs/common';
import type { AssistantCard } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import {
  AI_PROVIDER,
  type AiContent,
  type AiPart,
  type AiProvider,
} from '../client/ai-provider.port';
import { assistantUnavailable } from '../domain/assistant-errors';
import type { AgentToolSet, ToolContext, ToolOutput } from '../tools/assistant-tool';
import { AssistantLimiter } from './assistant-limiter.service';

/** Most calls to the model for one customer message (a tool round is one call) */
export const MAX_ROUNDS = 5;
/** The whole turn must end within this, so an HTTP request never hangs behind a slow model */
export const TURN_DEADLINE_MS = 45_000;
/** One call to the model must end within this (or the time left in the turn, whichever is shorter) */
export const CALL_TIMEOUT_MS = 20_000;

type ToolCallPart = Extract<AiPart, { kind: 'tool_call' }>;
type ToolResultPart = Extract<AiPart, { kind: 'tool_result' }>;

/**
 * One entry point of the agent (ADR-0010): "Đặt lịch bằng chat" or "Hỗ trợ". Same loop, same provider and limits;
 * only the standing instructions, the tools and what a tool call is audited against differ.
 */
export interface AgentEntry {
  /** Standing instructions for a turn that starts at `now` */
  systemPrompt(now: Date): string;
  tools: AgentToolSet;
  /** Entity every tool call of the turn is audited against */
  auditEntity: { type: string; id: string };
  /** Given to the tools on top of the customer, e.g. the support ticket being answered */
  toolContext?: Omit<ToolContext, 'userId'>;
}

export interface AgentInput {
  /** Taken from the token (booking chat) or the ticket's owner (support), never from the model */
  userId: string;
  entry: AgentEntry;
  /** Earlier turns of the conversation, oldest first */
  history: AiContent[];
  text: string;
}

/** How far a turn got, filled in while it runs; the service reads it when the turn fails */
export interface AgentProgress {
  /** At least one call reached the model and came back, so the turn used the provider's quota */
  modelAnswered: boolean;
}

export interface AgentResult {
  /** The final answer */
  text: string;
  /** Cards from every tool the agent used, in call order */
  cards: AssistantCard[];
  /** Every model and tool content of this turn as exchanged with the provider, stored to replay on the next turns */
  steps: AiContent[];
}

/**
 * The agent loop (ADR-0010): ask the model, run the tools it calls, give it the results, until it answers in text.
 * A tool takes the customer from the token and the model never sees or sets an id of a person, so a prompt
 * injection can only make the agent read what this customer could already read.
 */
@Injectable()
export class AgentRunner {
  constructor(
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    private readonly limiter: AssistantLimiter,
    private readonly audit: AuditService,
  ) {}

  async run(
    input: AgentInput,
    progress: AgentProgress = { modelAnswered: false },
  ): Promise<AgentResult> {
    const startedAt = Date.now();
    const system = input.entry.systemPrompt(new Date(startedAt));
    const declarations = input.entry.tools.declarations();
    const contents: AiContent[] = [
      ...input.history,
      { role: 'user', parts: [{ kind: 'text', text: input.text }] },
    ];
    const steps: AiContent[] = [];
    const cards: AssistantCard[] = [];

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const timeLeft = TURN_DEADLINE_MS - (Date.now() - startedAt);
      if (timeLeft <= 0) break;

      await this.limiter.takeProviderCall();
      const parts = await this.provider.generate({
        system,
        contents,
        tools: declarations,
        timeoutMs: Math.min(CALL_TIMEOUT_MS, timeLeft),
      });
      progress.modelAnswered = true;
      const modelContent: AiContent = { role: 'model', parts };
      contents.push(modelContent);
      steps.push(modelContent);

      const calls = parts.filter((part): part is ToolCallPart => part.kind === 'tool_call');
      if (calls.length === 0) {
        const text = parts
          .map((part) => (part.kind === 'text' ? part.text : ''))
          .join('')
          .trim();
        // Nothing to show: a blocked prompt or an empty reply
        if (!text) throw assistantUnavailable();
        return { text, cards, steps };
      }

      const results: ToolResultPart[] = [];
      for (const call of calls) {
        const { part, card } = await this.runTool(input, call);
        results.push(part);
        if (card) cards.push(card);
      }
      const toolContent: AiContent = { role: 'tool', parts: results };
      contents.push(toolContent);
      steps.push(toolContent);
    }
    // Still calling tools after the last round, or out of time
    throw assistantUnavailable();
  }

  /** A tool that fails with a business error tells the model what went wrong so it can explain it or try again */
  private async runTool(
    input: AgentInput,
    call: ToolCallPart,
  ): Promise<{ part: ToolResultPart; card?: AssistantCard }> {
    const tool = input.entry.tools.get(call.name);
    let output: ToolOutput | undefined;
    let error: string | undefined;

    if (!tool) {
      error = `Không có công cụ ${call.name}`;
    } else {
      const args = tool.argsSchema.safeParse(call.args);
      if (!args.success) {
        error = `Tham số không hợp lệ: ${args.error.issues
          .map((issue) => `${issue.path.join('.') || 'args'}: ${issue.message}`)
          .join('; ')}`;
      } else {
        try {
          output = await tool.execute(
            { userId: input.userId, ...input.entry.toolContext },
            args.data,
          );
        } catch (caught) {
          if (!(caught instanceof AppException)) throw caught;
          error = caught.message;
        }
      }
    }

    // The tool and whether it worked, never its arguments or result: those may hold the customer's data
    await this.audit.record({
      action: 'assistant.tool_called',
      entityType: input.entry.auditEntity.type,
      entityId: input.entry.auditEntity.id,
      actorId: input.userId,
      actorRole: 'CUSTOMER',
      metadata: { tool: call.name, ok: error === undefined },
    });

    return {
      part: {
        kind: 'tool_result',
        callId: call.callId,
        name: call.name,
        result: output?.result ?? { error },
      },
      card: output?.card,
    };
  }
}
