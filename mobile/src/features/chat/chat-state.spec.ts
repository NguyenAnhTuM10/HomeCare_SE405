import type { ChatMessage } from '@homecare/shared';
import { applyRead, mergeMessages, unreadUpTo } from './chat-state';

function message(
  id: string,
  senderRole: ChatMessage['senderRole'],
  minute: number,
  readAt: string | null = null,
): ChatMessage {
  return {
    id,
    bookingId: 'booking-1',
    senderRole,
    body: `tin ${id}`,
    masked: false,
    createdAt: `2026-12-16T08:${String(minute).padStart(2, '0')}:00.000Z`,
    readAt,
  };
}

const READ_AT = '2026-12-16T09:00:00.000Z';

describe('mergeMessages', () => {
  it('sorts oldest first and drops duplicates by id', () => {
    const page = [message('m3', 'CUSTOMER', 3), message('m2', 'TECHNICIAN', 2)];
    const merged = mergeMessages(page, [
      message('m1', 'CUSTOMER', 1),
      message('m3', 'CUSTOMER', 3),
    ]);
    expect(merged.map(({ id }) => id)).toEqual(['m1', 'm2', 'm3']);
  });

  it('orders messages created in the same millisecond by id', () => {
    const merged = mergeMessages([], [message('m2', 'CUSTOMER', 1), message('m1', 'CUSTOMER', 1)]);
    expect(merged.map(({ id }) => id)).toEqual(['m1', 'm2']);
  });

  it('keeps readAt when the same message arrives again without it', () => {
    // Response của POST và `chat.message_created` cùng mang một tin; `chat.read` có thể đến giữa hai lần.
    const read = [message('m1', 'CUSTOMER', 1, READ_AT)];
    expect(mergeMessages(read, [message('m1', 'CUSTOMER', 1)])[0]?.readAt).toBe(READ_AT);
  });
});

describe('applyRead', () => {
  const messages = [
    message('m1', 'CUSTOMER', 1),
    message('m2', 'TECHNICIAN', 2),
    message('m3', 'CUSTOMER', 3),
    message('m4', 'CUSTOMER', 4),
  ];

  it("marks the other side's messages up to the given message", () => {
    const next = applyRead(messages, {
      readerRole: 'TECHNICIAN',
      upToMessageId: 'm3',
      readAt: READ_AT,
    });
    expect(next.map(({ readAt }) => readAt)).toEqual([READ_AT, null, READ_AT, null]);
  });

  it("never marks the reader's own messages", () => {
    const next = applyRead(messages, {
      readerRole: 'CUSTOMER',
      upToMessageId: 'm4',
      readAt: READ_AT,
    });
    expect(next.map(({ readAt }) => readAt)).toEqual([null, READ_AT, null, null]);
  });

  it('compares ids when the given message is not loaded', () => {
    const next = applyRead(messages, {
      readerRole: 'TECHNICIAN',
      upToMessageId: 'm9',
      readAt: READ_AT,
    });
    expect(next.filter(({ readAt }) => readAt).map(({ id }) => id)).toEqual(['m1', 'm3', 'm4']);
  });

  it('returns the same array when nothing changes', () => {
    const read = applyRead(messages, {
      readerRole: 'TECHNICIAN',
      upToMessageId: 'm4',
      readAt: READ_AT,
    });
    expect(
      applyRead(read, { readerRole: 'TECHNICIAN', upToMessageId: 'm4', readAt: READ_AT }),
    ).toBe(read);
  });
});

describe('unreadUpTo', () => {
  it("returns the newest id while the other side's messages are unread", () => {
    const messages = [message('m1', 'TECHNICIAN', 1), message('m2', 'CUSTOMER', 2)];
    expect(unreadUpTo(messages, 'CUSTOMER')).toBe('m2');
  });

  it('returns null when only own or already read messages remain', () => {
    const messages = [message('m1', 'TECHNICIAN', 1, READ_AT), message('m2', 'CUSTOMER', 2)];
    expect(unreadUpTo(messages, 'CUSTOMER')).toBeNull();
    expect(unreadUpTo([], 'CUSTOMER')).toBeNull();
  });
});
