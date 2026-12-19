import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { SupportOutboxEvent, supportMessageCreatedEventSchema } from '@homecare/shared';
import type { Queue } from 'bullmq';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { SUPPORT_BOT_REPLY } from '../processor/support-bot-reply.job';

/**
 * Outbox handler of `support.message_created` (HC-95), worker only. The relay runs a whole batch in one 5-second
 * transaction, so this only queues the answer; the model is called by `SupportBotReplyProcessor`.
 * Only a customer's message while the bot handles the ticket (docs/specs/support.md section 7).
 */
@Injectable()
export class SupportMessageListener {
  constructor(@InjectQueue(SUPPORT_BOT_REPLY.queueName) private readonly queue: Queue) {}

  @OnEvent(SupportOutboxEvent.MESSAGE_CREATED, { suppressErrors: false })
  async onMessageCreated(payload: unknown): Promise<void> {
    const event = supportMessageCreatedEventSchema.parse(payload);
    if (event.senderKind !== 'CUSTOMER' || event.ticketStatus !== 'BOT') return;
    await enqueue(
      this.queue,
      SUPPORT_BOT_REPLY,
      { ticketId: event.ticketId, messageId: event.messageId },
      { jobId: jobIdOf(SUPPORT_BOT_REPLY.name, event.messageId) },
    );
  }
}
