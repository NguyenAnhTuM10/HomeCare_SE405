import type { AiContent } from '../client/ai-provider.port';

/** Assistant replies this far back are replayed with their tool steps; older ones keep only their text */
export const REPLAYED_ASSISTANT_TURNS = 6;

/** Most messages loaded from a conversation into one model call */
export const HISTORY_MESSAGE_LIMIT = 30;

export interface StoredMessage {
  role: 'USER' | 'ASSISTANT';
  text: string;
  /** The model and tool contents of the turn as exchanged with the provider (assistant messages only) */
  steps: AiContent[] | null;
}

/**
 * Turns the stored messages (oldest first) into the contents of the next call. The latest replies are replayed
 * from `steps` so tool results and the provider's opaque data (thought signatures) reach the model again as it
 * produced them; older replies are reduced to their text to keep the prompt small.
 */
export function buildHistory(messages: StoredMessage[]): AiContent[] {
  const replayFrom = lastAssistantIndexes(messages, REPLAYED_ASSISTANT_TURNS);
  return messages.flatMap((message, index): AiContent[] => {
    if (message.role === 'USER')
      return [{ role: 'user', parts: [{ kind: 'text', text: message.text }] }];
    if (message.steps && replayFrom.has(index)) return message.steps;
    return [{ role: 'model', parts: [{ kind: 'text', text: message.text }] }];
  });
}

function lastAssistantIndexes(messages: StoredMessage[], count: number): Set<number> {
  const indexes: number[] = [];
  messages.forEach((message, index) => {
    if (message.role === 'ASSISTANT') indexes.push(index);
  });
  return new Set(indexes.slice(-count));
}
