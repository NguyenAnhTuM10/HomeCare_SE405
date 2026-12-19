import type { SupportActorKind, SupportMessage, SupportTicket } from '@homecare/shared';
import type { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import type { BookingQueryService } from '../../booking';
import type { SupportTicketService } from '../../support';
import { ScriptedAiProvider, scriptedCall, scriptedText } from '../client/scripted-ai.provider';
import type { EmbeddingProvider } from '../client/embedding-provider.port';
import type { PolicyMatch, PolicyRepository } from '../repository/policy.repository';
import { GetMyBookingsTool } from '../tools/get-my-bookings.tool';
import { HandoffToStaffTool } from '../tools/handoff-to-staff.tool';
import { SearchPoliciesTool } from '../tools/search-policies.tool';
import { SupportToolRegistry } from '../tools/support-tool.registry';
import { AgentRunner } from './agent.runner';
import type { AssistantLimiter } from './assistant-limiter.service';
import { SupportBotService } from './support-bot.service';

const OWNER = '0193d7a4-0000-7000-8000-000000000001';
const TICKET = '0193d7a4-0000-7000-8000-0000000000aa';

let seq = 0;
const message = (senderKind: SupportActorKind, body: string): SupportMessage => ({
  id: `msg-${++seq}`,
  ticketId: TICKET,
  senderKind,
  body,
  createdAt: new Date().toISOString(),
});

const ticket = (patch: Partial<SupportTicket> = {}): SupportTicket => ({
  id: TICKET,
  customerId: OWNER,
  bookingId: null,
  status: 'BOT',
  handoffReason: null,
  assigneeId: null,
  lastMessageAt: new Date().toISOString(),
  resolvedAt: null,
  createdAt: new Date().toISOString(),
  ...patch,
});

describe('SupportBotService', () => {
  let provider: ScriptedAiProvider;
  let tickets: {
    getBotContext: jest.Mock;
    postBotMessage: jest.Mock;
    handoffToStaff: jest.Mock;
  };
  let bookings: { listOwned: jest.Mock };
  let policies: { nearest: jest.Mock };
  let limiter: { takeMessage: jest.Mock; refundMessage: jest.Mock; takeProviderCall: jest.Mock };
  let audit: { record: jest.Mock };
  let bot: SupportBotService;
  /** Calls to the support service, in order, to check the reply comes before the handoff */
  let calls: string[];

  /** A ticket with the bot whose messages are `messages`; returns the last one, the message to answer */
  const context = (messages: SupportMessage[], patch: Partial<SupportTicket> = {}) => {
    tickets.getBotContext.mockResolvedValue({ ticket: ticket(patch), messages });
    return messages[messages.length - 1];
  };

  beforeEach(() => {
    provider = new ScriptedAiProvider();
    calls = [];
    tickets = {
      getBotContext: jest.fn(),
      postBotMessage: jest.fn().mockImplementation((input: { body: string }) => {
        calls.push('post');
        return Promise.resolve(message('BOT', input.body));
      }),
      handoffToStaff: jest.fn().mockImplementation(({ reason }: { reason: string }) => {
        calls.push(`handoff:${reason}`);
        return Promise.resolve(ticket({ status: 'WAITING_STAFF' }));
      }),
    };
    bookings = { listOwned: jest.fn().mockResolvedValue({ items: [] }) };
    policies = { nearest: jest.fn().mockResolvedValue([]) };
    const embeddings: EmbeddingProvider = {
      embedDocuments: jest.fn(),
      embedQuery: jest.fn().mockResolvedValue([0.1, 0.2]),
    };
    limiter = {
      takeMessage: jest.fn().mockResolvedValue({ key: 'slot' }),
      refundMessage: jest.fn().mockResolvedValue(undefined),
      takeProviderCall: jest.fn().mockResolvedValue(undefined),
    };
    audit = { record: jest.fn().mockResolvedValue(undefined) };
    const runner = new AgentRunner(
      provider,
      limiter as unknown as AssistantLimiter,
      audit as unknown as AuditService,
    );
    const tools = new SupportToolRegistry(
      new GetMyBookingsTool(bookings as unknown as BookingQueryService),
      new SearchPoliciesTool(embeddings, policies as unknown as PolicyRepository),
      new HandoffToStaffTool(),
    );
    bot = new SupportBotService(
      tickets as unknown as SupportTicketService,
      runner,
      limiter as unknown as AssistantLimiter,
      tools,
    );
    // Expected failures are logged; keep the test output clean
    jest.spyOn(bot['logger'], 'warn').mockImplementation();
  });

  describe('support entry of the agent', () => {
    it('answers with the support prompt and tools, replying to that customer message', async () => {
      const question = context([message('CUSTOMER', 'Chào bạn')]);
      provider.enqueue(scriptedText('Chào bạn, mình có thể giúp gì?'));

      await bot.answer(TICKET, question.id);

      const [request] = provider.requests;
      expect(request.system).toContain('trợ lý hỗ trợ khách hàng của HomeCare');
      expect(request.tools.map((tool) => tool.name)).toEqual([
        'get_my_bookings',
        'search_policies',
        'handoff_to_staff',
      ]);
      expect(request.contents).toEqual([
        { role: 'user', parts: [{ kind: 'text', text: 'Chào bạn' }] },
      ]);
      expect(tickets.postBotMessage).toHaveBeenCalledWith({
        ticketId: TICKET,
        replyToMessageId: question.id,
        body: 'Chào bạn, mình có thể giúp gì?',
      });
      expect(tickets.handoffToStaff).not.toHaveBeenCalled();
      expect(limiter.takeMessage).toHaveBeenCalledWith(OWNER);
    });

    it('looks up bookings as the ticket owner only, whatever user the model names', async () => {
      const question = context([message('CUSTOMER', 'Đơn của tôi tới đâu rồi?')]);
      provider.enqueue(
        scriptedCall('get_my_bookings', { tab: 'upcoming', userId: 'someone-else' }, 'bad'),
        scriptedCall('get_my_bookings', { tab: 'active' }, 'good'),
        scriptedText('Đơn của bạn đang được thực hiện.'),
      );

      await bot.answer(TICKET, question.id);

      expect(bookings.listOwned).toHaveBeenCalledTimes(1);
      expect(bookings.listOwned).toHaveBeenCalledWith(OWNER, { tab: 'active', limit: 5 });
      expect(JSON.stringify(provider.requests[1].contents.at(-1))).toContain(
        'Tham số không hợp lệ',
      );
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'assistant.tool_called',
          entityType: 'support_ticket',
          entityId: TICKET,
          actorId: OWNER,
        }),
      );
    });

    it('tells the model which booking the ticket is about', async () => {
      const question = context([message('CUSTOMER', 'Lịch này sao rồi?')], {
        bookingId: '0193d7a4-0000-7000-8000-0000000000bb',
      });
      provider.enqueue(scriptedText('Mình xem giúp bạn.'));

      await bot.answer(TICKET, question.id);

      expect(provider.requests[0].system).toContain('0193d7a4-0000-7000-8000-0000000000bb');
    });
  });

  describe('policy questions (RAG)', () => {
    const cancellation: PolicyMatch = {
      source: 'huy-va-doi-lich.md',
      title: 'Hủy và đổi lịch hẹn',
      section: 'Phí hủy',
      content: 'Hủy khi còn ít nhất 2 giờ trước giờ hẹn thì miễn phí.',
      score: 0.82,
    };

    it('answers a policy question from the passages found, with their source, and keeps the ticket', async () => {
      const question = context([message('CUSTOMER', 'Hủy lịch có mất phí không?')]);
      policies.nearest.mockResolvedValue([cancellation]);
      provider.enqueue(
        scriptedCall('search_policies', { query: 'phí hủy lịch' }),
        scriptedText(
          'Hủy trước giờ hẹn ít nhất 2 giờ thì miễn phí. Nguồn: Hủy và đổi lịch hẹn, mục "Phí hủy"',
        ),
      );

      await bot.answer(TICKET, question.id);

      expect(JSON.stringify(provider.requests[1].contents.at(-1))).toContain(
        'Hủy và đổi lịch hẹn, mục \\"Phí hủy\\"',
      );
      expect(calls).toEqual(['post']);
    });

    it('hands a refund question to staff (MONEY) after answering what the policy says', async () => {
      const question = context([message('CUSTOMER', 'Tôi muốn được hoàn tiền đơn hôm qua')]);
      policies.nearest.mockResolvedValue([{ ...cancellation, section: 'Hoàn tiền' }]);
      provider.enqueue(
        scriptedCall('search_policies', { query: 'hoàn tiền' }),
        scriptedCall('handoff_to_staff', { reason: 'MONEY' }),
        scriptedText('Mình đã chuyển yêu cầu hoàn tiền cho nhân viên.'),
      );

      await bot.answer(TICKET, question.id);

      expect(calls).toEqual(['post', 'handoff:MONEY']);
    });
  });

  describe('handoff rules', () => {
    it.each(['MONEY', 'SAFETY', 'CUSTOMER_REQUEST', 'BOT_UNRESOLVED'] as const)(
      'posts the reply, then hands the ticket to staff with the reason the model gave (%s)',
      async (reason) => {
        const question = context([message('CUSTOMER', 'Tôi cần gặp người thật')]);
        provider.enqueue(
          scriptedCall('handoff_to_staff', { reason }),
          scriptedText('Mình đã chuyển cho nhân viên.'),
        );

        await bot.answer(TICKET, question.id);

        expect(calls).toEqual(['post', `handoff:${reason}`]);
        expect(tickets.handoffToStaff).toHaveBeenCalledWith({ ticketId: TICKET, reason });
      },
    );

    it('rejects a reason the bot may not give', async () => {
      const question = context([message('CUSTOMER', 'x')]);
      provider.enqueue(
        scriptedCall('handoff_to_staff', { reason: 'STAFF_TAKEOVER' }),
        scriptedText('Mình chưa chuyển được.'),
      );

      await bot.answer(TICKET, question.id);

      expect(calls).toEqual(['post']);
    });

    it('keeps the first reason when the model asks twice', async () => {
      const question = context([message('CUSTOMER', 'Bị trừ tiền và thợ dọa tôi')]);
      provider.enqueue(
        [
          ...scriptedCall('handoff_to_staff', { reason: 'SAFETY' }, 'a'),
          ...scriptedCall('handoff_to_staff', { reason: 'MONEY' }, 'b'),
        ],
        scriptedText('Đã chuyển nhân viên.'),
      );

      await bot.answer(TICKET, question.id);

      expect(calls).toEqual(['post', 'handoff:SAFETY']);
    });
  });

  describe('two bot answers', () => {
    it('still answers after one bot answer', async () => {
      const question = context([
        message('CUSTOMER', 'Câu 1'),
        message('BOT', 'Trả lời 1'),
        message('CUSTOMER', 'Câu 2'),
      ]);
      provider.enqueue(scriptedText('Trả lời 2'));

      await bot.answer(TICKET, question.id);

      expect(calls).toEqual(['post']);
      expect(provider.requests[0].contents).toHaveLength(3);
    });

    it('hands off as BOT_UNRESOLVED after two bot answers, without asking the model or using the allowance', async () => {
      const question = context([
        message('CUSTOMER', 'Câu 1'),
        message('BOT', 'Trả lời 1'),
        message('CUSTOMER', 'Câu 2'),
        message('BOT', 'Trả lời 2'),
        message('CUSTOMER', 'Vẫn chưa được'),
      ]);

      await bot.answer(TICKET, question.id);

      expect(calls).toEqual(['handoff:BOT_UNRESOLVED']);
      expect(provider.requests).toHaveLength(0);
      expect(limiter.takeMessage).not.toHaveBeenCalled();
    });
  });

  describe('idempotency', () => {
    it('saves the model answer before posting it, so a retry can reuse it', async () => {
      const question = context([message('CUSTOMER', 'Hoàn tiền giúp tôi')]);
      const save = jest.fn().mockImplementation(() => {
        calls.push('save');
        return Promise.resolve();
      });
      provider.enqueue(
        scriptedCall('handoff_to_staff', { reason: 'MONEY' }),
        scriptedText('Đã chuyển.'),
      );

      await bot.answer(TICKET, question.id, { save });

      expect(save).toHaveBeenCalledWith({ text: 'Đã chuyển.', handoff: 'MONEY' });
      expect(calls).toEqual(['save', 'post', 'handoff:MONEY']);
    });

    it('reuses a saved answer on a retry: no model call, same reply, same handoff', async () => {
      // The first attempt posted the reply, then the handoff failed: the ticket is still with the bot
      // An earlier bot answer plus the one already posted: the 2-answer rule must not apply to a retry
      const question = message('CUSTOMER', 'Hoàn tiền giúp tôi');
      context([
        message('CUSTOMER', 'a'),
        message('BOT', 'b'),
        question,
        message('BOT', 'Đã chuyển.'),
      ]);
      const save = jest.fn();

      await bot.answer(TICKET, question.id, {
        saved: { text: 'Đã chuyển.', handoff: 'MONEY' },
        save,
      });

      expect(provider.requests).toHaveLength(0);
      expect(limiter.takeMessage).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(tickets.postBotMessage).toHaveBeenCalledWith({
        ticketId: TICKET,
        replyToMessageId: question.id,
        body: 'Đã chuyển.',
      });
      expect(calls).toEqual(['post', 'handoff:MONEY']);
    });

    it.each([
      ['the ticket is gone', null],
      ['the ticket is with staff', { ticket: ticket({ status: 'WAITING_STAFF' }), messages: [] }],
    ])('does nothing when %s', async (_case, value) => {
      tickets.getBotContext.mockResolvedValue(value);

      await bot.answer(TICKET, 'msg-x');

      expect(calls).toEqual([]);
      expect(provider.requests).toHaveLength(0);
    });

    it('does nothing for a message that is not a customer message of the ticket', async () => {
      const answer = context([message('CUSTOMER', 'Câu'), message('BOT', 'Trả lời')]);

      await bot.answer(TICKET, answer.id);
      await bot.answer(TICKET, 'not-in-ticket');

      expect(calls).toEqual([]);
      expect(provider.requests).toHaveLength(0);
    });

    it('does not hand off when the reply was not saved because staff took the ticket meanwhile', async () => {
      const question = context([message('CUSTOMER', 'Hoàn tiền giúp tôi')]);
      tickets.postBotMessage.mockResolvedValueOnce(null);
      provider.enqueue(scriptedCall('handoff_to_staff', { reason: 'MONEY' }), scriptedText('ok'));

      await bot.answer(TICKET, question.id);

      expect(tickets.handoffToStaff).not.toHaveBeenCalled();
    });

    it('runs again for the same message through postBotMessage, which keeps the first answer', async () => {
      const question = context([message('CUSTOMER', 'Chào')]);
      provider.enqueue(scriptedText('Lần 1'), scriptedText('Lần 2'));

      await bot.answer(TICKET, question.id);
      await bot.answer(TICKET, question.id);

      const replyTo = tickets.postBotMessage.mock.calls.map(
        ([input]: [{ replyToMessageId: string }]) => input.replyToMessageId,
      );
      expect(replyTo).toEqual([question.id, question.id]);
    });

    it('lets a failure to save the reply through, so the job is retried', async () => {
      const question = context([message('CUSTOMER', 'Chào')]);
      tickets.postBotMessage.mockRejectedValueOnce(new Error('database down'));
      provider.enqueue(scriptedText('Xin chào'));

      await expect(bot.answer(TICKET, question.id)).rejects.toThrow('database down');
      expect(tickets.handoffToStaff).not.toHaveBeenCalled();
    });
  });

  describe('when the model cannot answer', () => {
    it.each([
      ['the provider is unavailable', new AppException('ASSISTANT_UNAVAILABLE', 'bận', 503)],
      ['no key is configured', new AppException('ASSISTANT_NOT_CONFIGURED', 'tắt', 503)],
    ])(
      'hands off as BOT_UNRESOLVED when %s, and gives the allowance back',
      async (_case, error) => {
        const question = context([message('CUSTOMER', 'Chào')]);
        provider.enqueue(error);

        await bot.answer(TICKET, question.id);

        expect(calls).toEqual(['handoff:BOT_UNRESOLVED']);
        expect(tickets.postBotMessage).not.toHaveBeenCalled();
        expect(limiter.refundMessage).toHaveBeenCalledWith({ key: 'slot' });
      },
    );

    it('lets any other error through so the job retries (its last attempt hands off)', async () => {
      const question = context([message('CUSTOMER', 'Chào')]);
      provider.enqueue(new Error('database down'));

      await expect(bot.answer(TICKET, question.id)).rejects.toThrow('database down');
      expect(calls).toEqual([]);
      expect(limiter.refundMessage).toHaveBeenCalledWith({ key: 'slot' });
    });

    it('hands off when the per-minute model budget is used up', async () => {
      const question = context([message('CUSTOMER', 'Chào')]);
      limiter.takeProviderCall.mockRejectedValueOnce(
        new AppException('ASSISTANT_UNAVAILABLE', 'bận', 503),
      );

      await bot.answer(TICKET, question.id);

      expect(calls).toEqual(['handoff:BOT_UNRESOLVED']);
      expect(provider.requests).toHaveLength(0);
    });

    it('hands off when the customer used up the daily allowance, without calling the model', async () => {
      const question = context([message('CUSTOMER', 'Chào')]);
      limiter.takeMessage.mockRejectedValueOnce(new AppException('RATE_LIMITED', 'hết', 429));

      await bot.answer(TICKET, question.id);

      expect(calls).toEqual(['handoff:BOT_UNRESOLVED']);
      expect(provider.requests).toHaveLength(0);
    });

    it('keeps the reason the model already asked for when the turn then fails', async () => {
      const question = context([message('CUSTOMER', 'Nhà tôi bị chập điện')]);
      provider.enqueue(scriptedCall('handoff_to_staff', { reason: 'SAFETY' }), scriptedText(' '));

      await bot.answer(TICKET, question.id);

      expect(calls).toEqual(['handoff:SAFETY']);
      // The model answered: the allowance is used
      expect(limiter.refundMessage).not.toHaveBeenCalled();
    });

    it('hands off as BOT_UNRESOLVED after a failed job', async () => {
      await bot.handOffAfterFailure(TICKET);

      expect(tickets.handoffToStaff).toHaveBeenCalledWith({
        ticketId: TICKET,
        reason: 'BOT_UNRESOLVED',
      });
    });
  });
});
