import type { AssistantBookingDraft, AssistantMessage } from '@homecare/shared';
import {
  confirmFailureKind,
  draftAddressLine,
  draftConfirmation,
  draftEnd,
  draftMinutesLeft,
  mergeAssistantMessages,
  sameInstant,
  sendFailureKind,
  serviceRequestText,
  vietnamDayOf,
} from './assistant-state';

function message(id: string, createdAt: string, text = id): AssistantMessage {
  return {
    id,
    conversationId: 'c1',
    role: 'USER',
    text,
    cards: [],
    createdAt,
  };
}

const draft: AssistantBookingDraft = {
  id: '0193d7a2-5b1c-7000-8000-000000000001',
  serviceTitle: 'Vệ sinh máy lạnh',
  scheduledStart: '2026-12-19T02:00:00.000Z',
  scheduledEnd: '2026-12-19T03:30:00.000Z',
  address: {
    id: 'a1',
    label: 'Nhà',
    line1: '12 Nguyễn Văn Linh',
    ward: null,
    district: 'Quận 7',
    city: 'TP Hồ Chí Minh',
  },
  quote: {
    serviceId: 's1',
    domain: 'CLEANING',
    serviceAmount: 300_000,
    platformFee: 20_000,
    discount: 0,
    total: 320_000,
    voucherCode: null,
    lines: [],
    note: null,
  },
  expiresAt: '2026-12-16T12:15:00.000Z',
  request: {
    serviceId: 's1',
    addressId: 'a1',
    scheduledStart: '2026-12-19T09:00:00+07:00',
    addOnIds: [],
  },
};

describe('mergeAssistantMessages', () => {
  it('orders oldest first by createdAt then id, and drops duplicates by id', () => {
    const a = message('a', '2026-12-16T10:00:00.000Z');
    const b = message('b', '2026-12-16T10:00:01.000Z');
    const c = message('c', '2026-12-16T10:00:01.000Z');
    const merged = mergeAssistantMessages([c, a], [b, a]);
    expect(merged.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the incoming copy of a message it already has', () => {
    const old = message('a', '2026-12-16T10:00:00.000Z', 'cũ');
    const fresh = message('a', '2026-12-16T10:00:00.000Z', 'mới');
    expect(mergeAssistantMessages([old], [fresh])).toEqual([fresh]);
  });
});

describe('draft time helpers', () => {
  it('treats +07:00 and Z spellings of the same instant as equal', () => {
    expect(sameInstant('2026-12-19T09:00:00+07:00', '2026-12-19T02:00:00.000Z')).toBe(true);
    expect(sameInstant('2026-12-19T10:00:00+07:00', '2026-12-19T02:00:00.000Z')).toBe(false);
  });

  it('gives the Vietnam calendar day, also after 17:00 UTC', () => {
    expect(vietnamDayOf('2026-12-19T02:00:00.000Z')).toBe('2026-12-19');
    expect(vietnamDayOf('2026-12-18T17:30:00.000Z')).toBe('2026-12-19');
  });

  it('writes the address on one line, skipping a missing ward', () => {
    expect(draftAddressLine(draft.address)).toBe('12 Nguyễn Văn Linh, Quận 7, TP Hồ Chí Minh');
  });

  it('keeps the draft duration when the start time changes', () => {
    expect(draftEnd(draft, '2026-12-20T07:00:00.000Z')).toBe('2026-12-20T08:30:00.000Z');
  });

  it('counts the minutes left rounded up, 0 once expired', () => {
    const expiry = Date.parse(draft.expiresAt);
    expect(draftMinutesLeft(draft, expiry - 15 * 60_000)).toBe(15);
    expect(draftMinutesLeft(draft, expiry - 61_000)).toBe(2);
    expect(draftMinutesLeft(draft, expiry - 1)).toBe(1);
    expect(draftMinutesLeft(draft, expiry)).toBe(0);
    // Clock of the phone behind the server: never more than the 15-minute TTL.
    expect(draftMinutesLeft(draft, expiry - 20 * 60_000)).toBe(15);
    expect(draftMinutesLeft(draft, expiry + 1)).toBe(0);
  });
});

describe('draftConfirmation', () => {
  it('sends the draft request as is, keyed by the draft id, when the time is kept', () => {
    expect(draftConfirmation(draft)).toEqual({ body: draft.request, key: draft.id });
    // Picking the proposed slot again (written in UTC) is still the proposed time.
    expect(draftConfirmation(draft, '2026-12-19T02:00:00.000Z')).toEqual({
      body: draft.request,
      key: draft.id,
    });
  });

  it('changes only scheduledStart and derives a key per time when the customer picks another time', () => {
    const start = '2026-12-20T03:00:00.000Z';
    const attempt = draftConfirmation(draft, start);
    expect(attempt.body).toEqual({ ...draft.request, scheduledStart: start });
    expect(attempt.key).toBe(`${draft.id}_${Date.parse(start)}`);
    // Same card, same time: same key, so a second tap or a resend makes one booking.
    expect(draftConfirmation(draft, start).key).toBe(attempt.key);
    expect(draftConfirmation(draft, '2026-12-20T04:00:00.000Z').key).not.toBe(attempt.key);
    // The server accepts 8-128 characters of A-Z, a-z, 0-9, _ and -.
    expect(attempt.key).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
  });

  it('never adds a price or a preferred technician to the body', () => {
    const { body } = draftConfirmation(draft, '2026-12-20T03:00:00.000Z');
    expect(Object.keys(body).sort()).toEqual(Object.keys(draft.request).sort());
  });
});

describe('confirmFailureKind', () => {
  it('is uncertain when the outcome is unknown', () => {
    expect(confirmFailureKind(undefined)).toBe('uncertain');
    expect(confirmFailureKind({ status: 0, code: 'INTERNAL' })).toBe('uncertain');
    expect(confirmFailureKind({ status: 502, code: 'INTERNAL' })).toBe('uncertain');
    expect(confirmFailureKind({ status: 409, code: 'IDEMPOTENCY_IN_PROGRESS' })).toBe('uncertain');
  });

  it('is rejected for a business refusal', () => {
    expect(confirmFailureKind({ status: 409, code: 'CUSTOMER_DEBT_OVERDUE' })).toBe('rejected');
    expect(confirmFailureKind({ status: 400, code: 'VALIDATION_FAILED' })).toBe('rejected');
    expect(confirmFailureKind({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' })).toBe('rejected');
  });
});

describe('sendFailureKind', () => {
  it('lets the customer resend after an assistant refusal, since nothing was stored', () => {
    expect(sendFailureKind({ status: 503, code: 'ASSISTANT_UNAVAILABLE' })).toBe('rejected');
    expect(sendFailureKind({ status: 503, code: 'ASSISTANT_NOT_CONFIGURED' })).toBe('rejected');
    expect(sendFailureKind({ status: 429, code: 'RATE_LIMITED' })).toBe('rejected');
  });

  it('reloads first when the message may have been stored', () => {
    expect(sendFailureKind(undefined)).toBe('uncertain');
    expect(sendFailureKind({ status: 0, code: 'INTERNAL' })).toBe('uncertain');
    expect(sendFailureKind({ status: 500, code: 'INTERNAL' })).toBe('uncertain');
  });

  it('starts over when the conversation is gone', () => {
    expect(sendFailureKind({ status: 404, code: 'NOT_FOUND' })).toBe('conversation-gone');
  });
});

it('asks the assistant for a service by its title', () => {
  expect(serviceRequestText({ title: 'Vệ sinh máy lạnh' })).toBe(
    'Tôi muốn đặt dịch vụ "Vệ sinh máy lạnh"',
  );
});
