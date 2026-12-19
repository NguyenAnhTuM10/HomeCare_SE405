/// <reference types="jest" />
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';
import { api } from '../api-client';
import { onOfferAction } from './index';

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { currentState: 'active' },
}));
jest.mock('expo', () => ({ isRunningInExpoGo: () => false }));
jest.mock('expo-constants', () => ({ __esModule: true, default: {} }));
jest.mock('../api-client', () => ({ api: jest.fn(), ApiError: class extends Error {} }));
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  setNotificationHandler: jest.fn(),
  registerTaskAsync: jest.fn().mockResolvedValue(undefined),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  dismissNotificationAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
}));

const BOOKING = '01938a5e-7c2a-7bb1-9d41-1a2b3c4d5e6f';
const data = {
  bookingId: BOOKING,
  offerId: 'o1',
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  notificationId: 'n1',
  type: 'dispatch.offer_created',
};
const accept = (actionIdentifier = 'accept') => ({
  actionIdentifier,
  notification: { request: { identifier: 'push-1', content: { data } } },
});
const accepted = [
  `/technician/jobs/${BOOKING}/status`,
  { method: 'PUT', body: { to: 'ASSIGNED' } },
] as const;

// Recorded when the module loaded, before beforeEach clears the mocks
const defineCalls = [...jest.mocked(TaskManager.defineTask).mock.calls];
const registerCalls = [...jest.mocked(Notifications.registerTaskAsync).mock.calls];
const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

/** Subscribes like the technician shell and returns what the OS would call on a button press */
function listen() {
  onOfferAction();
  const [handler] = jest.mocked(Notifications.addNotificationResponseReceivedListener).mock
    .calls[0]!;
  return handler as (response: unknown) => void;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(api).mockResolvedValue({});
  jest.mocked(Notifications.dismissNotificationAsync).mockResolvedValue(undefined);
  jest.mocked(Notifications.scheduleNotificationAsync).mockResolvedValue('local');
  Object.assign(Platform, { OS: 'android' });
  Object.assign(AppState, { currentState: 'active' });
});

it('defines and registers the Android background task once', () => {
  expect(defineCalls.map(([name]) => name)).toEqual(['homecare-offer-action']);
  expect(registerCalls).toEqual([['homecare-offer-action']]);
});

it('answers a button press from the raw payload of the background task', async () => {
  const [, task] = defineCalls[0]!;
  const payload = {
    actionIdentifier: 'accept',
    notification: {
      request: { identifier: 'push-1', content: { dataString: JSON.stringify(data) } },
    },
  };
  await task({ data: payload, error: null, executionInfo: {} } as Parameters<typeof task>[0]);
  expect(api).toHaveBeenCalledWith(...accepted);
});

it('leaves a press on Android in the background to the task', async () => {
  Object.assign(AppState, { currentState: 'background' });
  listen()(accept());
  await flush();
  expect(api).not.toHaveBeenCalled();
});

it.each([
  ['Android', 'android', 'active'],
  ['iOS', 'ios', 'background'],
])('answers a press while the listener runs on %s', async (_name, os, state) => {
  Object.assign(Platform, { OS: os });
  Object.assign(AppState, { currentState: state });
  listen()(accept());
  await flush();
  expect(api).toHaveBeenCalledWith(...accepted);
});

it('does nothing for a plain tap', async () => {
  listen()(accept('expo.modules.notifications.actions.DEFAULT'));
  await flush();
  expect(api).not.toHaveBeenCalled();
  expect(Notifications.dismissNotificationAsync).not.toHaveBeenCalled();
});
