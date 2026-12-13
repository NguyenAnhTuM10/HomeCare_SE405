import type { AiContent } from '../client/ai-provider.port';
import { buildHistory, REPLAYED_ASSISTANT_TURNS, type StoredMessage } from './history';

const user = (text: string): StoredMessage => ({ role: 'USER', text, steps: null });

/** A reply that used a tool: three contents, the last one holding the final text */
const reply = (text: string, id: number): StoredMessage => ({
  role: 'ASSISTANT',
  text,
  steps: [
    {
      role: 'model',
      parts: [{ kind: 'tool_call', callId: `c${id}`, name: 'search_services', args: {} }],
    },
    {
      role: 'tool',
      parts: [
        { kind: 'tool_result', callId: `c${id}`, name: 'search_services', result: { n: id } },
      ],
    },
    { role: 'model', parts: [{ kind: 'text', text }] },
  ],
});

describe('buildHistory', () => {
  it('turns a customer message into a user content', () => {
    expect(buildHistory([user('Xin chào')])).toEqual<AiContent[]>([
      { role: 'user', parts: [{ kind: 'text', text: 'Xin chào' }] },
    ]);
  });

  it('replays a recent reply from its steps, so tool results and provider data reach the model again', () => {
    const history = buildHistory([user('hỏi'), reply('đáp', 1)]);
    expect(history).toHaveLength(4);
    expect(history[1].parts[0]).toMatchObject({ kind: 'tool_call', callId: 'c1' });
    expect(history[2].role).toBe('tool');
    expect(history[3].parts[0]).toMatchObject({ kind: 'text', text: 'đáp' });
  });

  it('keeps only the text of replies older than the replayed ones', () => {
    const messages: StoredMessage[] = [];
    for (let i = 1; i <= REPLAYED_ASSISTANT_TURNS + 1; i++) {
      messages.push(user(`hỏi ${i}`), reply(`đáp ${i}`, i));
    }
    const history = buildHistory(messages);

    // The oldest reply is one text content; each of the others is three
    expect(history).toHaveLength(
      (REPLAYED_ASSISTANT_TURNS + 1) * 1 + 1 + REPLAYED_ASSISTANT_TURNS * 3,
    );
    expect(history[1]).toEqual({ role: 'model', parts: [{ kind: 'text', text: 'đáp 1' }] });
    expect(history[3].parts[0]).toMatchObject({ kind: 'tool_call', callId: 'c2' });
  });

  it('falls back to the text when a reply has no stored steps', () => {
    const history = buildHistory([{ role: 'ASSISTANT', text: 'đáp', steps: null }]);
    expect(history).toEqual<AiContent[]>([
      { role: 'model', parts: [{ kind: 'text', text: 'đáp' }] },
    ]);
  });
});
