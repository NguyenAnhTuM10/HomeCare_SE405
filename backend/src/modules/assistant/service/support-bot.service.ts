import { Injectable, Logger } from '@nestjs/common';
import type { SupportBotHandoffReason, SupportTicket } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { SupportTicketService } from '../../support';
import { buildSupportSystemPrompt } from '../domain/support-prompt';
import {
  buildSupportTurn,
  MAX_BOT_REPLIES,
  SUPPORT_CONTEXT_LIMIT,
  type SupportTurn,
} from '../domain/support-turn';
import { SupportToolRegistry } from '../tools/support-tool.registry';
import { AgentRunner, type AgentProgress } from './agent.runner';
import { AssistantLimiter } from './assistant-limiter.service';

/** What the model answered for one customer message */
export interface BotAnswer {
  text: string;
  /** Reason the model gave to `handoff_to_staff`, if it called it */
  handoff: SupportBotHandoffReason | null;
}

/** Where the job keeps the model's answer between attempts */
export interface AnswerMemo {
  saved?: BotAnswer;
  save(answer: BotAnswer): Promise<void>;
}

/**
 * The "Hỗ trợ" entry of the agent (HC-95): answers one customer message of a support ticket the bot is handling,
 * or hands the ticket to staff. Runs in the worker, from a queue job (never inside the outbox transaction).
 *
 * Safe to run again for the same message: nothing happens once the ticket has left BOT, and
 * `postBotMessage` keeps the first answer to a message. The bot never stays silent: when the model fails, is out of
 * quota or the customer's daily allowance is used up, the ticket goes to staff (BOT_UNRESOLVED); other errors are
 * retried by the job, whose last attempt hands off too.
 */
@Injectable()
export class SupportBotService {
  private readonly logger = new Logger(SupportBotService.name);

  constructor(
    private readonly tickets: SupportTicketService,
    private readonly agent: AgentRunner,
    private readonly limiter: AssistantLimiter,
    private readonly tools: SupportToolRegistry,
  ) {}

  /**
   * `memo` keeps the model's answer across retries of the same job: once the model has answered, a retry posts that
   * answer and hands off with that reason instead of asking the model again (which costs quota and may decide
   * differently after the customer was already told staff has the ticket).
   */
  async answer(ticketId: string, messageId: string, memo?: AnswerMemo): Promise<void> {
    const context = await this.tickets.getBotContext(ticketId, SUPPORT_CONTEXT_LIMIT);
    if (!context || context.ticket.status !== 'BOT') return;
    const turn = buildSupportTurn(context.messages, messageId);
    if (!turn) return;

    let answer = memo?.saved;
    if (!answer) {
      // Two answers did not settle it: a person takes over, without asking the model again
      if (turn.botReplies >= MAX_BOT_REPLIES) {
        await this.handoff(ticketId, 'BOT_UNRESOLVED');
        return;
      }

      let requested: SupportBotHandoffReason | null = null;
      try {
        const text = await this.runAgent(context.ticket, turn, (reason) => {
          requested ??= reason;
        });
        answer = { text, handoff: requested };
      } catch (err) {
        // Database or Redis trouble: let the job retry (its last attempt hands off)
        if (!(err instanceof AppException)) throw err;
        // The model is unavailable, not configured or over a limit: a person answers instead of a silent bot
        this.logger.warn({ err, ticketId }, 'Support bot could not answer; handing off to staff');
        await this.handoff(ticketId, requested ?? 'BOT_UNRESOLVED');
        return;
      }
      await memo?.save(answer);
    }

    // Reply first: once the ticket is with staff the bot can no longer post, and the customer should read why
    const posted = await this.tickets.postBotMessage({
      ticketId,
      replyToMessageId: messageId,
      body: answer.text,
    });
    if (posted && answer.handoff) await this.handoff(ticketId, answer.handoff);
  }

  /** The last attempt of a job failed: the customer still gets a person */
  async handOffAfterFailure(ticketId: string): Promise<void> {
    await this.handoff(ticketId, 'BOT_UNRESOLVED');
  }

  /**
   * One turn of the agent as the ticket's owner (never someone the model names). Counts against the customer's
   * daily assistant allowance like the booking chat; the slot is given back when the model never answered.
   */
  private async runAgent(
    ticket: SupportTicket,
    turn: SupportTurn,
    requestHandoff: (reason: SupportBotHandoffReason) => void,
  ): Promise<string> {
    const slot = await this.limiter.takeMessage(ticket.customerId);
    const progress: AgentProgress = { modelAnswered: false };
    try {
      const result = await this.agent.run(
        {
          userId: ticket.customerId,
          entry: {
            systemPrompt: (now) => buildSupportSystemPrompt(now, ticket),
            tools: this.tools,
            auditEntity: { type: 'support_ticket', id: ticket.id },
            toolContext: { support: { ticketId: ticket.id, requestHandoff } },
          },
          history: turn.history,
          text: turn.text,
        },
        progress,
      );
      return result.text;
    } catch (err) {
      if (!progress.modelAnswered) await this.limiter.refundMessage(slot);
      throw err;
    }
  }

  private async handoff(ticketId: string, reason: SupportBotHandoffReason): Promise<void> {
    await this.tickets.handoffToStaff({ ticketId, reason });
  }
}
