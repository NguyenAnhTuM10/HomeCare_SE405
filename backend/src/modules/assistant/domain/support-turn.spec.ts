import type { SupportActorKind, SupportMessage } from '@homecare/shared';
import { buildSupportTurn } from './support-turn';

let seq = 0;
const msg = (senderKind: SupportActorKind, body: string): SupportMessage => ({
  id: `m${++seq}`,
  ticketId: 't1',
  senderKind,
  body,
  createdAt: new Date(Date.UTC(2026, 11, 18, 0, seq)).toISOString(),
});

describe('buildSupportTurn', () => {
  it('answers the first message with no history', () => {
    const first = msg('CUSTOMER', 'Thợ chưa tới');

    expect(buildSupportTurn([first], first.id)).toEqual({
      history: [],
      text: 'Thợ chưa tới',
      botReplies: 0,
    });
  });

  it('replays customer messages as the user and bot answers as the model, and counts the bot answers', () => {
    const messages = [
      msg('CUSTOMER', 'Đơn của tôi đâu?'),
      msg('BOT', 'Đơn đang chờ thợ.'),
      msg('CUSTOMER', 'Bao lâu nữa?'),
    ];

    expect(buildSupportTurn(messages, messages[2].id)).toEqual({
      history: [
        { role: 'user', parts: [{ kind: 'text', text: 'Đơn của tôi đâu?' }] },
        { role: 'model', parts: [{ kind: 'text', text: 'Đơn đang chờ thợ.' }] },
      ],
      text: 'Bao lâu nữa?',
      botReplies: 1,
    });
  });

  it('joins customer messages the bot has not answered yet into the question, so turns alternate', () => {
    const messages = [msg('CUSTOMER', 'Chào'), msg('CUSTOMER', 'Thợ đến trễ 1 tiếng')];

    expect(buildSupportTurn(messages, messages[1].id)).toMatchObject({
      history: [],
      text: 'Chào\nThợ đến trễ 1 tiếng',
    });
  });

  it('ignores messages written after the one being answered: they have their own job', () => {
    const messages = [msg('CUSTOMER', 'Câu 1'), msg('BOT', 'Trả lời 1'), msg('CUSTOMER', 'Câu 2')];

    expect(buildSupportTurn(messages, messages[0].id)).toEqual({
      history: [],
      text: 'Câu 1',
      botReplies: 0,
    });
  });

  it('leaves staff and system messages out of what the model reads', () => {
    const messages = [msg('CUSTOMER', 'A'), msg('SYSTEM', 'hệ thống'), msg('CUSTOMER', 'B')];

    expect(buildSupportTurn(messages, messages[2].id)?.text).toBe('A\nB');
  });

  it('returns null for a message that is not a customer message of the context', () => {
    const messages = [msg('CUSTOMER', 'A'), msg('BOT', 'B')];

    expect(buildSupportTurn(messages, messages[1].id)).toBeNull();
    expect(buildSupportTurn(messages, 'missing')).toBeNull();
  });
});
