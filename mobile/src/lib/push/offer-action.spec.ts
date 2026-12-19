/// <reference types="jest" />
import { ApiError } from '../api-client';
import {
  readOfferAction,
  runOfferAction,
  type OfferAction,
  type OfferActionDeps,
} from './offer-action';

// The real ApiError comes from api-client, which loads these native modules
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { hostUri: '127.0.0.1:8081' } },
}));

jest.mock('expo-secure-store', () => ({
  __esModule: true,
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const BOOKING = '01938a5e-7c2a-7bb1-9d41-1a2b3c4d5e6f';
const NOW = Date.parse('2026-12-19T02:00:00.000Z');
const EXPIRES_AT = '2026-12-19T02:01:30.000Z';
const OFFER_TYPE = 'dispatch.offer_created';

const pushData = {
  bookingId: BOOKING,
  offerId: 'o1',
  expiresAt: EXPIRES_AT,
  notificationId: 'n1',
  type: OFFER_TYPE,
};

/** `addNotificationResponseReceivedListener`: mapped response with `content.data` */
function listenerResponse(actionIdentifier: string, data: Record<string, unknown> = pushData) {
  return {
    actionIdentifier,
    notification: { request: { identifier: 'push-1', content: { data } } },
  };
}

/** Android background task: raw bundle, the push data as a JSON string */
function taskPayload(actionIdentifier: string) {
  return {
    actionIdentifier,
    notification: {
      request: { identifier: 'push-1', content: { dataString: JSON.stringify(pushData) } },
    },
  };
}

describe('readOfferAction', () => {
  it('reads Nhận from the listener response', () => {
    expect(readOfferAction(listenerResponse('accept'))).toEqual({
      notificationId: 'push-1',
      action: 'accept',
      bookingId: BOOKING,
      expiresAt: EXPIRES_AT,
    });
  });

  it('reads Từ chối from the Android task payload', () => {
    expect(readOfferAction(taskPayload('decline'))).toEqual({
      notificationId: 'push-1',
      action: 'decline',
      bookingId: BOOKING,
      expiresAt: EXPIRES_AT,
    });
  });

  it('ignores a plain tap, another push and a newly arrived push', () => {
    expect(
      readOfferAction(listenerResponse('expo.modules.notifications.actions.DEFAULT')),
    ).toBeNull();
    expect(
      readOfferAction(listenerResponse('accept', { ...pushData, type: 'booking.status_changed' })),
    ).toBeNull();
    // The task also runs when a push arrives: no actionIdentifier
    const arrived = { notification: null, data: {} };
    expect(readOfferAction(arrived)).toBeNull();
  });
});

describe('runOfferAction', () => {
  const put = jest.fn<Promise<unknown>, [string, unknown]>();
  const dismiss = jest.fn<Promise<void>, [string]>();
  const present = jest.fn<Promise<void>, Parameters<OfferActionDeps['present']>>();
  const deps: OfferActionDeps = { put, dismiss, present, now: () => NOW };
  const offer = (action: OfferAction['action'], expiresAt = EXPIRES_AT): OfferAction => ({
    notificationId: 'push-1',
    action,
    bookingId: BOOKING,
    expiresAt,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    put.mockResolvedValue({});
    dismiss.mockResolvedValue(undefined);
    present.mockResolvedValue(undefined);
  });

  it('accepts the job like the job screen and reports it', async () => {
    await expect(runOfferAction(offer('accept'), deps)).resolves.toBe('accepted');
    expect(put).toHaveBeenCalledWith(`/technician/jobs/${BOOKING}/status`, { to: 'ASSIGNED' });
    expect(dismiss).toHaveBeenCalledWith('push-1');
    expect(present).toHaveBeenCalledWith({
      title: 'Đã nhận việc',
      body: expect.any(String),
      data: { type: OFFER_TYPE, bookingId: BOOKING },
    });
  });

  it('declines with the offer deadline', async () => {
    await expect(runOfferAction(offer('decline'), deps)).resolves.toBe('declined');
    expect(put).toHaveBeenCalledWith(`/technician/jobs/${BOOKING}/decline`, {
      offerExpiresAt: EXPIRES_AT,
    });
    expect(present).toHaveBeenCalledWith(expect.objectContaining({ title: 'Đã từ chối việc' }));
  });

  it('removes the push before calling the server', async () => {
    await runOfferAction(offer('accept'), deps);
    expect(dismiss.mock.invocationCallOrder[0]).toBeLessThan(put.mock.invocationCallOrder[0]);
  });

  it('does not call the server for an offer already past its deadline', async () => {
    const expired = offer('accept', new Date(NOW).toISOString());
    await expect(runOfferAction(expired, deps)).resolves.toBe('expired');
    expect(put).not.toHaveBeenCalled();
    expect(dismiss).toHaveBeenCalledWith('push-1');
    expect(present).toHaveBeenCalledWith(expect.objectContaining({ title: 'Lời mời đã hết hạn' }));
  });

  it.each([
    [
      'taken, expired or already answered',
      new ApiError(409, 'BOOKING_INVALID_TRANSITION', 'x'),
      'expired',
    ],
    ['changed meanwhile', new ApiError(409, 'BOOKING_VERSION_CONFLICT', 'x'), 'expired'],
    ['not taking jobs', new ApiError(403, 'FORBIDDEN', 'x'), 'offline'],
    ['offline phone', new ApiError(0, 'INTERNAL', 'x'), 'failed'],
    ['server error', new ApiError(500, 'INTERNAL', 'x'), 'failed'],
    ['unexpected error', new Error('boom'), 'failed'],
  ])('reports %s', async (_case, failure, result) => {
    put.mockRejectedValue(failure);
    await expect(runOfferAction(offer('accept'), deps)).resolves.toBe(result);
    expect(present).toHaveBeenCalledTimes(1);
  });
});
