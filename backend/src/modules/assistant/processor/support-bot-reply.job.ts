import { z } from 'zod';
import { defineJob } from '../../../infra/queue';
import { SUPPORT_BOT_HANDOFF_REASONS } from '../tools/handoff-to-staff.tool';

export const supportBotReplyJobSchema = z
  .object({
    ticketId: z.uuid(),
    messageId: z.uuid(),
    /** Set by the processor once the model has answered, so a retry reuses it (never by the producer) */
    answer: z
      .object({ text: z.string().min(1), handoff: z.enum(SUPPORT_BOT_HANDOFF_REASONS).nullable() })
      .strict()
      .optional(),
  })
  .strict();

/**
 * One customer message of a ticket the bot is handling (HC-95). Job id = the message, so a redelivered outbox event
 * adds nothing. Few attempts: a job that keeps failing hands the ticket to staff instead of retrying for long.
 */
export const SUPPORT_BOT_REPLY = defineJob({
  queueName: 'assistant-support',
  name: 'support.bot_reply',
  schema: supportBotReplyJobSchema,
});

export const SUPPORT_BOT_REPLY_ATTEMPTS = 3;
