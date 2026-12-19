import { JobOfferAction, NotificationTemplate, type NotificationData } from '@homecare/shared';
import { ApiError } from '../api-client';

/** Bấm nút trên push lời mời (HC-97). Thuần để test; nối với expo-notifications ở `./index.ts`. */
export interface OfferAction {
  /** `request.identifier` của push, để gỡ khỏi khay */
  notificationId: string;
  action: JobOfferAction;
  bookingId: string;
  expiresAt: string;
}

export type OfferActionResult = 'accepted' | 'declined' | 'expired' | 'offline' | 'failed';

export interface OfferActionDeps {
  put(path: string, body: unknown): Promise<unknown>;
  dismiss(notificationId: string): Promise<void>;
  present(content: { title: string; body: string; data: Record<string, unknown> }): Promise<void>;
  now(): number;
}

/** Response from the listener (content.data) or the raw Android task payload (content.dataString) */
interface ResponseLike {
  actionIdentifier?: string;
  notification?: {
    request: {
      identifier: string;
      content: { data?: Record<string, unknown> | null; dataString?: string };
    };
  } | null;
}

export const OFFER_RESULT_MESSAGES: Record<OfferActionResult, { title: string; body: string }> = {
  accepted: { title: 'Đã nhận việc', body: 'Bạn đã nhận công việc mới. Chạm để xem chi tiết.' },
  declined: { title: 'Đã từ chối việc', body: 'Bạn đã từ chối lời mời nhận việc.' },
  expired: {
    title: 'Lời mời đã hết hạn',
    body: 'Lời mời công việc đã hết hạn hoặc không còn khả dụng.',
  },
  offline: {
    title: 'Chưa nhận được việc',
    body: 'Hãy bật nhận việc trong app rồi nhận lại. Chạm để mở công việc.',
  },
  failed: {
    title: 'Chưa xử lý được lời mời',
    body: 'Chạm để mở app và thử lại.',
  },
};

/** `null`: không phải nút Nhận/Từ chối của push lời mời (chạm thường, push khác, push mới đến). */
export function readOfferAction(payload: ResponseLike): OfferAction | null {
  const { actionIdentifier, notification } = payload;
  if (actionIdentifier !== JobOfferAction.ACCEPT && actionIdentifier !== JobOfferAction.DECLINE) {
    return null;
  }
  const { identifier, content } = notification!.request;
  // Task nền Android nhận data của push dạng chuỗi JSON (NotificationSerializer của expo-notifications)
  const data = (content.data ?? JSON.parse(content.dataString ?? '{}')) as Record<string, unknown>;
  if (data.type !== NotificationTemplate.DISPATCH_OFFER_CREATED) return null;
  const { bookingId, expiresAt } = data as NotificationData['dispatch.offer_created'];
  return { notificationId: identifier, action: actionIdentifier, bookingId, expiresAt };
}

/** Gỡ push, gọi API như màn chi tiết công việc, rồi báo kết quả bằng một thông báo trên máy. */
export async function runOfferAction(
  offer: OfferAction,
  deps: OfferActionDeps,
): Promise<OfferActionResult> {
  await deps.dismiss(offer.notificationId);
  const result = await respond(offer, deps);
  await deps.present({
    ...OFFER_RESULT_MESSAGES[result],
    data: { type: NotificationTemplate.DISPATCH_OFFER_CREATED, bookingId: offer.bookingId },
  });
  return result;
}

async function respond(
  { action, bookingId, expiresAt }: OfferAction,
  deps: OfferActionDeps,
): Promise<OfferActionResult> {
  if (Date.parse(expiresAt) <= deps.now()) return 'expired';
  const path = `/technician/jobs/${bookingId}`;
  try {
    if (action === JobOfferAction.ACCEPT) {
      await deps.put(`${path}/status`, { to: 'ASSIGNED' });
      return 'accepted';
    }
    await deps.put(`${path}/decline`, { offerExpiresAt: expiresAt });
    return 'declined';
  } catch (failure) {
    // 409: hết hạn, người khác đã nhận, hoặc đã xử lý; 403: chưa bật nhận việc
    if (failure instanceof ApiError && failure.status === 409) return 'expired';
    if (failure instanceof ApiError && failure.status === 403) return 'offline';
    return 'failed';
  }
}
