import type { SupportMessage } from '@homecare/shared';
import type { AiContent } from '../client/ai-provider.port';

/** After this many bot answers in a ticket, a new customer message means the bot did not solve it (ADR-0010) */
export const MAX_BOT_REPLIES = 2;

/** Messages of the ticket the bot reads before answering (`SupportTicketService.getBotContext`) */
export const SUPPORT_CONTEXT_LIMIT = 30;

export interface SupportTurn {
  /** Earlier exchanges of the ticket, for the model */
  history: AiContent[];
  /** The customer's message being answered, with any earlier ones the bot has not answered yet */
  text: string;
  /** Bot answers in the ticket before this message */
  botReplies: number;
}

/**
 * Turns the ticket's messages (oldest first) into the turn that answers `messageId`. Only what came before and
 * including that message counts: a later message has its own job. Customer messages are the user's turns and bot
 * answers the model's; staff and system messages are left out (a ticket with staff is no longer the bot's).
 * Customer messages the bot has not answered yet are joined with the one being answered, so the model reads every
 * question and user and model turns alternate.
 *
 * Returns null when the message is not a customer message among `messages` (deleted, or older than the context).
 */
export function buildSupportTurn(
  messages: SupportMessage[],
  messageId: string,
): SupportTurn | null {
  const end = messages.findIndex((message) => message.id === messageId);
  if (end < 0 || messages[end].senderKind !== 'CUSTOMER') return null;

  const contents: AiContent[] = [];
  let botReplies = 0;
  for (const message of messages.slice(0, end + 1)) {
    if (message.senderKind === 'BOT') botReplies += 1;
    const role =
      message.senderKind === 'CUSTOMER' ? 'user' : message.senderKind === 'BOT' ? 'model' : null;
    if (!role) continue;
    const last = contents.at(-1);
    if (last?.role === role) {
      last.parts.push({ kind: 'text', text: message.body });
    } else {
      contents.push({ role, parts: [{ kind: 'text', text: message.body }] });
    }
  }

  // The last content is the customer's: it ends with the message being answered
  const question = contents.pop()!;
  return {
    history: contents,
    text: question.parts.map((part) => (part.kind === 'text' ? part.text : '')).join('\n'),
    botReplies,
  };
}
