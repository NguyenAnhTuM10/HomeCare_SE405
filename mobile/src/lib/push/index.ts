import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';
import { JOB_OFFER_CATEGORY_ID, JOB_OFFER_CHANNEL_ID, JobOfferAction } from '@homecare/shared';
import { api } from '../api-client';
import { readOfferAction, runOfferAction, type OfferActionDeps } from './offer-action';

/**
 * Push qua Expo (HC-93). Spec: docs/specs/mobile-notifications.md; server: docs/specs/notifications.md
 * mục 3 và 4.5. Chỉ chạy trên Android/iOS bản development build trở lên: Expo Go không nhận push
 * từ SDK 53, bản web không có push.
 */
export const pushSupported =
  Platform.OS === 'ios' || (Platform.OS === 'android' && !isRunningInExpoGo());

/** Kênh Android mà Expo dùng khi push không ghi `channelId`. */
const ANDROID_CHANNEL_ID = 'default';

/** `registered`: đã gửi token lên server. `denied`: người dùng chưa cho quyền. */
export type PushRegistration = 'registered' | 'denied' | 'unavailable';

if (pushSupported) {
  // App đang mở vẫn hiện banner; danh sách và chuông trong app cập nhật qua socket.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

function isGranted(permission: Notifications.NotificationPermissionsStatus): boolean {
  return (
    permission.granted ||
    permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  );
}

/** Người dùng đã từ chối (hoặc tắt trong cài đặt) thông báo của app; chưa hỏi lần nào thì `false`. */
export async function pushPermissionBlocked(): Promise<boolean> {
  if (!pushSupported) return false;
  const permission = await Notifications.getPermissionsAsync();
  return !isGranted(permission) && permission.status === 'denied';
}

/** EAS project id, Expo cần để cấp push token (`eas init` ghi vào `app.json`). */
function easProjectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/**
 * Xin quyền (chỉ khi `ask` và hệ điều hành còn cho hỏi), lấy Expo push token và gắn vào phiên đăng nhập
 * hiện tại (`PUT /notifications/push-token`, server lấy phiên từ access token). Gọi lại nhiều lần
 * không sao. Ném lỗi khi mất mạng (Expo hoặc API): người gọi thử lại sau.
 */
export async function registerForPush(ask: boolean): Promise<PushRegistration> {
  if (!pushSupported) return 'unavailable';
  if (Platform.OS === 'android') {
    // Android 13+ chỉ hiện hộp xin quyền khi đã có ít nhất một kênh.
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: 'Thông báo',
      importance: Notifications.AndroidImportance.HIGH,
    });
    await Notifications.setNotificationChannelAsync(JOB_OFFER_CHANNEL_ID, {
      name: 'Lời mời nhận việc',
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }
  // Nút trên push lời mời (HC-97); chạy nền, không mở app
  await Notifications.setNotificationCategoryAsync(JOB_OFFER_CATEGORY_ID, [
    {
      identifier: JobOfferAction.ACCEPT,
      buttonTitle: 'Nhận',
      options: { opensAppToForeground: false },
    },
    {
      identifier: JobOfferAction.DECLINE,
      buttonTitle: 'Từ chối',
      options: { opensAppToForeground: false },
    },
  ]);

  let permission = await Notifications.getPermissionsAsync();
  if (ask && !isGranted(permission) && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync();
  }
  if (!isGranted(permission)) return 'denied';

  const projectId = easProjectId();
  if (!projectId) {
    if (__DEV__) console.warn('[push] app.json chưa có extra.eas.projectId (chạy `eas init`).');
    return 'unavailable';
  }

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  await api<void>('/notifications/push-token', { method: 'PUT', body: { token } });
  return 'registered';
}

/** Gỡ token khỏi phiên hiện tại. Gọi trước khi đăng xuất, khi access token còn dùng được. */
export async function unregisterFromPush(): Promise<void> {
  if (!pushSupported) return;
  await api<void>('/notifications/push-token', { method: 'DELETE' });
}

/** Hệ điều hành đổi token (cài lại dịch vụ push, khôi phục máy): đăng ký lại. */
export function onPushTokenChange(listener: () => void): () => void {
  if (!pushSupported) return () => undefined;
  const subscription = Notifications.addPushTokenListener(() => listener());
  return () => subscription.remove();
}

/**
 * Người dùng bấm vào push, kể cả push đã mở app từ trạng thái tắt. Nhận `data` của push (mục 4.5
 * của notifications.md). Mỗi lần bấm chỉ gọi listener một lần.
 */
export function onPushOpened(listener: (data: Record<string, unknown>) => void): () => void {
  if (!pushSupported) return () => undefined;

  const handle = (response: Notifications.NotificationResponse) => {
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    // Lần bấm đã mở app được giữ lại; xóa để đăng nhập lại không mở lại màn cũ.
    Notifications.clearLastNotificationResponse();
    listener(response.notification.request.content.data ?? {});
  };

  const last = Notifications.getLastNotificationResponse();
  if (last) handle(last);
  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  return () => subscription.remove();
}

const offerDeps: OfferActionDeps = {
  put: (path, body) => api(path, { method: 'PUT', body }),
  dismiss: (id) => Notifications.dismissNotificationAsync(id),
  present: (content) =>
    Notifications.scheduleNotificationAsync({
      content,
      trigger: { channelId: JOB_OFFER_CHANNEL_ID },
    }).then(() => undefined),
  now: Date.now,
};

function respondToOffer(payload: Parameters<typeof readOfferAction>[0]): Promise<void> {
  const offer = readOfferAction(payload);
  return offer ? runOfferAction(offer, offerDeps).then(() => undefined) : Promise.resolve();
}

/** Android chạy task này khi bấm nút lúc app ở nền hoặc đã tắt (expo-notifications registerTaskAsync). */
const OFFER_ACTION_TASK = 'homecare-offer-action';
if (pushSupported && Platform.OS === 'android') {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(OFFER_ACTION_TASK, ({ data }) =>
    respondToOffer(data as Parameters<typeof readOfferAction>[0]),
  );
  void Notifications.registerTaskAsync(OFFER_ACTION_TASK).catch((error) => {
    if (__DEV__) console.warn('[push] Không đăng ký được task lời mời.', error);
  });
}

/**
 * Bấm Nhận/Từ chối lúc app đang mở. Android ở nền hoặc tắt thì task trên xử lý, nên bỏ qua để
 * không gọi API hai lần.
 */
export function onOfferAction(): () => void {
  if (!pushSupported) return () => undefined;
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    if (Platform.OS === 'android' && AppState.currentState !== 'active') return;
    void respondToOffer(response).catch((error) => {
      if (__DEV__) console.warn('[push] Không xử lý được nút lời mời.', error);
    });
  });
  return () => subscription.remove();
}
