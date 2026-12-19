import type { Job } from 'bullmq';
import type { SupportBotService } from '../service/support-bot.service';
import { SUPPORT_BOT_REPLY } from './support-bot-reply.job';
import { SupportBotReplyProcessor } from './support-bot-reply.processor';

const data = {
  ticketId: '0193d7a4-0000-7000-8000-0000000000aa',
  messageId: '0193d7a4-0000-7000-8000-0000000000bb',
};

const job = (attemptsMade: number, attempts = 3, extra: object = {}) =>
  ({
    id: 'j1',
    name: SUPPORT_BOT_REPLY.name,
    data: { ...data, ...extra },
    attemptsMade,
    opts: { attempts },
    updateData: jest.fn().mockResolvedValue(undefined),
  }) as unknown as Job;

describe('SupportBotReplyProcessor', () => {
  let bot: { answer: jest.Mock; handOffAfterFailure: jest.Mock };
  let processor: SupportBotReplyProcessor;

  beforeEach(() => {
    bot = {
      answer: jest.fn().mockResolvedValue(undefined),
      handOffAfterFailure: jest.fn().mockResolvedValue(undefined),
    };
    processor = new SupportBotReplyProcessor(bot as unknown as SupportBotService);
    jest.spyOn(processor['logger'], 'log').mockImplementation();
    jest.spyOn(processor['logger'], 'warn').mockImplementation();
    jest.spyOn(processor['logger'], 'error').mockImplementation();
  });

  it('answers the message of the job and keeps the model answer in the job data', async () => {
    const first = job(0);
    await processor.process(first);

    expect(bot.answer).toHaveBeenCalledWith(data.ticketId, data.messageId, {
      saved: undefined,
      save: expect.any(Function),
    });
    const [, , memo] = bot.answer.mock.calls[0] as [
      string,
      string,
      { save(answer: object): Promise<void> },
    ];
    await memo.save({ text: 'Trả lời', handoff: 'MONEY' });
    expect(first.updateData).toHaveBeenCalledWith({
      ...data,
      answer: { text: 'Trả lời', handoff: 'MONEY' },
    });
  });

  it('gives a retry the answer saved by an earlier attempt', async () => {
    const answer = { text: 'Trả lời', handoff: null };
    await processor.process(job(1, 3, { answer }));

    expect(bot.answer).toHaveBeenCalledWith(
      data.ticketId,
      data.messageId,
      expect.objectContaining({ saved: answer }),
    );
  });

  it('lets an early failure through for a retry, without handing off', async () => {
    bot.answer.mockRejectedValueOnce(new Error('database down'));

    await expect(processor.process(job(1))).rejects.toThrow('database down');
    expect(bot.handOffAfterFailure).not.toHaveBeenCalled();
  });

  it('hands the ticket to staff when the last attempt fails, and still reports the failure', async () => {
    bot.answer.mockRejectedValueOnce(new Error('database down'));

    await expect(processor.process(job(2))).rejects.toThrow('database down');
    expect(bot.handOffAfterFailure).toHaveBeenCalledWith(data.ticketId);
  });

  it('reports the original failure even when the handoff fails too', async () => {
    bot.answer.mockRejectedValueOnce(new Error('database down'));
    bot.handOffAfterFailure.mockRejectedValueOnce(new Error('still down'));

    await expect(processor.process(job(2))).rejects.toThrow('database down');
  });

  it('fails at once on a bad payload, without retrying', async () => {
    const bad = { ...job(0), data: { ticketId: 'x' } } as Job;

    await expect(processor.process(bad)).rejects.toMatchObject({ name: 'UnrecoverableError' });
    expect(bot.answer).not.toHaveBeenCalled();
  });
});
