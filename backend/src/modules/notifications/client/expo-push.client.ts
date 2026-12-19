import { Injectable } from '@nestjs/common';

import { AppConfig } from '../../../common/config/app-config';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const TIMEOUT_MS = 10_000;

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  /** Reaches the app with the tap, to open the right screen */
  data: Record<string, unknown>;
  /** Category the app registered: adds its action buttons (HC-97) */
  categoryId?: string;
  /** Android notification channel; Expo uses "default" without it */
  channelId?: string;
  /** Unix seconds after which an undelivered push is dropped */
  expiration?: number;
}

/** Expo's answer per message. `details.error` names the cause, e.g. DeviceNotRegistered. */
export type PushTicket =
  { status: 'ok'; id: string } | { status: 'error'; message: string; details?: { error?: string } };

/**
 * Expo Push API over plain `fetch` (no SDK). Up to 100 messages per request; one user has far
 * fewer devices. Push receipts are not checked (out of scope, spec section 2).
 */
@Injectable()
export class ExpoPushClient {
  constructor(private readonly config: AppConfig) {}

  /** One ticket per message, in order. Rejects when Expo did not take the request at all. */
  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    const token = this.config.get('EXPO_ACCESS_TOKEN');
    const response = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(
        messages.map((message) => ({ ...message, sound: 'default', priority: 'high' })),
      ),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The body may echo the tokens, which must not reach logs or `lastError`
    if (!response.ok) throw new Error(`Expo push request failed: HTTP ${response.status}`);
    const { data } = (await response.json()) as { data: PushTicket[] };
    return data;
  }
}
