import type { SupportMessageCreatedEvent } from '@homecare/shared';
import type { Queue } from 'bullmq';
import { SUPPORT_BOT_REPLY } from '../processor/support-bot-reply.job';
import { SupportMessageListener } from './support-message.listener';

const event = (patch: Partial<SupportMessageCreatedEvent> = {}): SupportMessageCreatedEvent => ({
  ticketId: '0193d7a4-0000-7000-8000-0000000000aa',
  messageId: '0193d7a4-0000-7000-8000-0000000000bb',
  customerId: '0193d7a4-0000-7000-8000-0000000000cc',
  bookingId: null,
  senderKind: 'CUSTOMER',
  ticketStatus: 'BOT',
  occurredAt: '2026-12-18T04:00:00.000Z',
  ...patch,
});

describe('SupportMessageListener', () => {
  let queue: { name: string; add: jest.Mock };
  let listener: SupportMessageListener;

  beforeEach(() => {
    queue = { name: SUPPORT_BOT_REPLY.queueName, add: jest.fn().mockResolvedValue({ id: 'x' }) };
    listener = new SupportMessageListener(queue as unknown as Queue);
  });

  it('queues one job per customer message, keyed by the message so a redelivery adds nothing', async () => {
    await listener.onMessageCreated(event());

    expect(queue.add).toHaveBeenCalledWith(
      SUPPORT_BOT_REPLY.name,
      {
        ticketId: '0193d7a4-0000-7000-8000-0000000000aa',
        messageId: '0193d7a4-0000-7000-8000-0000000000bb',
      },
      { jobId: 'support.bot_reply.0193d7a4-0000-7000-8000-0000000000bb' },
    );
  });

  it.each([
    ['a bot message', { senderKind: 'BOT' as const }],
    ['a staff message', { senderKind: 'STAFF' as const }],
    ['a ticket waiting for staff', { ticketStatus: 'WAITING_STAFF' as const }],
    ['a ticket with staff', { ticketStatus: 'IN_PROGRESS' as const }],
  ])('ignores %s', async (_case, patch) => {
    await listener.onMessageCreated(event(patch));

    expect(queue.add).not.toHaveBeenCalled();
  });

  it('rejects a malformed event, so the relay keeps it for inspection', async () => {
    await expect(listener.onMessageCreated({ ticketId: 'x' })).rejects.toThrow();
  });
});
