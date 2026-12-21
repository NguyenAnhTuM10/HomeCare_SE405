import { Injectable } from '@nestjs/common';
import type { Job } from 'bullmq';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../../infra/queue';
import { SupportBotService } from '../service/support-bot.service';
import { SUPPORT_BOT_REPLY, supportBotReplyJobSchema } from './support-bot-reply.job';

/**
 * Runs the support bot for one customer message (HC-95). An error (database, Redis) is retried by BullMQ; on the
 * last attempt the ticket goes to staff first, so a broken job never leaves the customer waiting on a silent bot.
 * The model's answer is kept in the job's data once it exists, so a retry does not ask the model again.
 */
@Injectable()
export class SupportBotReplyProcessor extends IdempotentProcessor<typeof supportBotReplyJobSchema> {
  readonly queueName = SUPPORT_BOT_REPLY.queueName;
  readonly schema = supportBotReplyJobSchema;

  constructor(private readonly bot: SupportBotService) {
    super();
  }

  protected async handle(data: z.output<typeof supportBotReplyJobSchema>, job: Job): Promise<void> {
    const { ticketId, messageId } = data;
    try {
      await this.bot.answer(ticketId, messageId, {
        saved: data.answer,
        save: (answer) => job.updateData({ ticketId, messageId, answer }),
      });
    } catch (err) {
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
        await this.bot.handOffAfterFailure(ticketId).catch((handoffErr: unknown) => {
          this.logger.error({ err: handoffErr, ticketId }, 'Support bot could not hand off');
        });
      }
      throw err;
    }
  }
}
