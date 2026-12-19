import { Injectable } from '@nestjs/common';
import {
  type AssistantConversation,
  type AssistantConversationList,
  type AssistantConversationsQuery,
  type AssistantMessagePage,
  type AssistantMessagesQuery,
  type SendAssistantMessageResponse,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { AiContent } from '../client/ai-provider.port';
import { buildHistory, HISTORY_MESSAGE_LIMIT } from '../domain/history';
import { buildSystemPrompt } from '../domain/system-prompt';
import { toConversationView, toMessageView } from '../mapper/assistant.mapper';
import { AssistantRepository } from '../repository/assistant.repository';
import { AssistantToolRegistry } from '../tools/assistant-tool.registry';
import { AgentRunner, type AgentProgress } from './agent.runner';
import { AssistantLimiter } from './assistant-limiter.service';

/**
 * Layer service (HC-53): the use cases of the assistant. Every use case works on the signed-in customer's own
 * conversations only; someone else's conversation answers NOT_FOUND like a missing one (no IDOR).
 */
@Injectable()
export class AssistantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: AssistantRepository,
    private readonly agent: AgentRunner,
    private readonly limiter: AssistantLimiter,
    private readonly tools: AssistantToolRegistry,
  ) {}

  async createConversation(userId: string): Promise<AssistantConversation> {
    return toConversationView(await this.repo.createConversation(userId));
  }

  async listConversations(
    userId: string,
    query: AssistantConversationsQuery,
  ): Promise<AssistantConversationList> {
    const rows = await this.repo.listConversations(userId, query.limit);
    return { items: rows.map(toConversationView) };
  }

  async listMessages(
    userId: string,
    conversationId: string,
    query: AssistantMessagesQuery,
  ): Promise<AssistantMessagePage> {
    await this.requireOwned(userId, conversationId);

    let before = null;
    if (query.before) {
      before = await this.repo.findMessageIn(conversationId, query.before);
      if (!before) throw AppException.notFound('Không tìm thấy tin nhắn');
    }
    // One extra row only tells whether an older page exists
    const rows = await this.repo.listMessagesNewestFirst(conversationId, query.limit + 1, before);
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toMessageView),
      nextCursor: rows.length > query.limit ? page[page.length - 1].id : null,
    };
  }

  /**
   * One customer message and the assistant's answer. Nothing is stored for a failed turn, so a retry starts from
   * the same conversation. The daily allowance is taken first and given back only when the model never answered
   * (no key, provider down, minute ceiling used up): a turn the model did answer used the quota, so a prompt that
   * keeps getting blocked or keeps the agent calling tools still counts.
   */
  async sendMessage(
    userId: string,
    conversationId: string,
    text: string,
  ): Promise<SendAssistantMessageResponse> {
    await this.requireOwned(userId, conversationId);
    const slot = await this.limiter.takeMessage(userId);
    const progress: AgentProgress = { modelAnswered: false };

    try {
      const userAt = new Date();
      const recent = await this.repo.listMessagesNewestFirst(
        conversationId,
        HISTORY_MESSAGE_LIMIT,
        null,
      );
      const history = buildHistory(
        recent.reverse().map((row) => ({
          role: row.role,
          text: row.text,
          steps: row.steps as AiContent[] | null,
        })),
      );

      const result = await this.agent.run(
        {
          userId,
          entry: {
            systemPrompt: buildSystemPrompt,
            tools: this.tools,
            auditEntity: { type: 'assistant_conversation', id: conversationId },
          },
          history,
          text,
        },
        progress,
      );

      // The reply is stamped after the message so the (createdAt, id) order always reads message, then reply
      const replyAt = new Date(Math.max(Date.now(), userAt.getTime() + 1));
      // A turn is stored whole or not at all: the customer's message, the reply and the conversation's last activity
      const saved = await this.prisma.$transaction(async (tx) => {
        const user = await this.repo.createMessage(
          { conversationId, role: 'USER', text, createdAt: userAt },
          tx,
        );
        const reply = await this.repo.createMessage(
          {
            conversationId,
            role: 'ASSISTANT',
            text: result.text,
            cards: result.cards,
            steps: result.steps,
            createdAt: replyAt,
          },
          tx,
        );
        await this.repo.touchConversation(conversationId, replyAt, tx);
        return { user, reply };
      });
      return { userMessage: toMessageView(saved.user), reply: toMessageView(saved.reply) };
    } catch (error) {
      if (!progress.modelAnswered) await this.limiter.refundMessage(slot);
      throw error;
    }
  }

  private async requireOwned(userId: string, conversationId: string): Promise<void> {
    const conversation = await this.repo.findOwnedConversation(userId, conversationId);
    if (!conversation) throw AppException.notFound('Không tìm thấy cuộc trò chuyện');
  }
}
