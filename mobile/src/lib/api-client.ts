import type {
  ApiErrorBody,
  AuthResponse,
  AuthUser,
  ChangePasswordInput,
  ErrorCode,
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from '@homecare/shared';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';

/**
 * API base URL.
 * - `EXPO_PUBLIC_API_URL` wins (staging/production tunnel, see docs/adr/0004-auth-tokens.md).
 * - In development the Expo packager knows the machine's LAN address, so a phone on the same
 *   Wi-Fi reaches the API on port 4000 without extra configuration.
 */
export function resolveApiBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:4000/api/v1` : 'http://localhost:4000/api/v1';
}

export const API_BASE_URL = resolveApiBaseUrl();

/** Same shape as the web client, so a screen can tell "wrong password" from "locked out". */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: ApiErrorBody['details'],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** ADR-0004: the refresh token lives in the OS keychain / keystore, never in AsyncStorage. */
const REFRESH_TOKEN_KEY = 'homecare.refresh_token';

let sessionOwner: string | null = null;
let accessToken: string | null = null;
export function quotePhotoSource(bookingId: string, quoteId: string, photoId: string) {
  return {
    uri:
      API_BASE_URL +
      '/bookings/' +
      encodeURIComponent(bookingId) +
      '/quotes/' +
      encodeURIComponent(quoteId) +
      '/photos/' +
      encodeURIComponent(photoId),
    headers: { Authorization: 'Bearer ' + accessToken },
  };
}
export function disputePhotoSource(disputeId: string, photoId: string) {
  return {
    uri:
      API_BASE_URL +
      '/disputes/' +
      encodeURIComponent(disputeId) +
      '/photos/' +
      encodeURIComponent(photoId),
    headers: { Authorization: 'Bearer ' + accessToken },
  };
}
let memoryRefreshToken: string | null = null;
let persistRefreshToken = true;
let refreshInFlight: Promise<AuthUser | null> | null = null;
let signingOut = false;

type SessionListener = (user: AuthUser | null) => void;
const sessionListeners = new Set<SessionListener>();

/** Lets the auth provider drop back to the login screen when a session is revoked server-side. */
export function onSessionChange(listener: SessionListener): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

function emitSession(user: AuthUser | null): void {
  for (const listener of sessionListeners) listener(user);
}

interface SendOptions {
  signal?: AbortSignal;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
}

/**
 * Gửi FormData (ảnh) bằng XMLHttpRequest thay cho `fetch`: Expo SDK 58 thay `fetch` toàn cục bằng bản riêng không nhận
 * tệp dạng `{ uri, name, type }` của React Native, nên trên máy thật mọi lượt tải ảnh hỏng trước khi rời máy.
 * Trả về `Response` để phần gia hạn phiên và đọc lỗi phía sau dùng chung một đường với `fetch`.
 */
function sendForm(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: FormData,
  signal?: AbortSignal,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const fail = () => {
      signal?.removeEventListener('abort', abort);
      reject(new Error('Upload failed'));
    };
    if (signal?.aborted) return fail();
    signal?.addEventListener('abort', abort);
    request.open(method, url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.onload = () => {
      signal?.removeEventListener('abort', abort);
      // Mã 204 không được có thân, chuỗi rỗng cũng bị từ chối.
      resolve(new Response(request.responseText || null, { status: request.status }));
    };
    request.onerror = fail;
    request.onabort = fail;
    request.send(body);
  });
}

async function send(
  path: string,
  { method = 'GET', body, idempotencyKey, signal }: SendOptions,
  token: string | null,
): Promise<Response> {
  const url = `${API_BASE_URL}${path}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    // ADR-0004: mobile clients get the refresh token in the body (web uses a cookie).
    'x-client-type': 'mobile',
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  try {
    // Không tự đặt Content-Type cho FormData: hệ thống phải thêm boundary của nó.
    if (body instanceof FormData) return await sendForm(url, method, headers, body, signal);
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return await fetch(url, { method, signal, headers, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'INTERNAL', 'Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.');
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as Partial<ApiErrorBody> | null;
  return new ApiError(
    res.status,
    body?.code ?? 'INTERNAL',
    body?.message ?? 'Có lỗi xảy ra. Vui lòng thử lại.',
    body?.details,
  );
}

/**
 * Chỉ cho bản web chạy thử trên máy (`EXPO_PUBLIC_KEEP_WEB_SESSION=1`): giữ phiên trong tab đang mở để tải lại trang
 * không bị đăng xuất, đóng tab là hết. Mặc định tắt; app trên điện thoại luôn dùng kho khóa của máy (ADR-0004).
 */
const tabSession = () =>
  process.env.EXPO_PUBLIC_KEEP_WEB_SESSION === '1' ? globalThis.sessionStorage : undefined;

async function readRefreshToken(): Promise<string | null> {
  if (memoryRefreshToken) return memoryRefreshToken;
  const kept = tabSession()?.getItem(REFRESH_TOKEN_KEY);
  if (kept) return kept;
  return SecureStore.getItemAsync(REFRESH_TOKEN_KEY).catch(() => null);
}

async function storeSession(data: AuthResponse): Promise<void> {
  sessionOwner = data.user.id;
  accessToken = data.accessToken;
  if (!data.refreshToken) return;
  if (persistRefreshToken) {
    memoryRefreshToken = null;
    const token = data.refreshToken;
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, token).catch(() => {
      // Kho khóa không dùng được (Expo web, hoặc keystore của máy lỗi): giữ token trong bộ nhớ để
      // phiên vẫn gia hạn được sau 15 phút, tới khi đóng app. Không ghi ra nơi khác (ADR-0004).
      memoryRefreshToken = token;
      tabSession()?.setItem(REFRESH_TOKEN_KEY, token);
    });
  } else {
    // "Ghi nhớ đăng nhập" off: the session ends when the app process does.
    memoryRefreshToken = data.refreshToken;
    await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => undefined);
  }
}

async function clearSession(): Promise<void> {
  sessionOwner = null;
  accessToken = null;
  memoryRefreshToken = null;
  tabSession()?.removeItem(REFRESH_TOKEN_KEY);
  await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => undefined);
}

/** The app is for customers and technicians; admins use the web operations console. */
function isAppRole(user: AuthUser): boolean {
  return user.role === 'CUSTOMER' || user.role === 'TECHNICIAN';
}

const WEB_ONLY_ACCOUNT = 'Tài khoản quản trị chỉ dùng trên trang quản trị web.';

/** POST /auth/login. Tokens are stored only after the role is accepted. */
export async function signIn(
  input: LoginInput,
  options: { persist?: boolean } = {},
): Promise<AuthUser> {
  persistRefreshToken = options.persist ?? true;
  const res = await send('/auth/login', { method: 'POST', body: input }, null);
  if (!res.ok) throw await toApiError(res);
  const data = (await res.json()) as AuthResponse;

  // Check the role BEFORE persisting: leaving an admin refresh token in SecureStore means a
  // killed app could come back as an admin session on the next launch.
  if (!isAppRole(data.user)) {
    // Best effort: revoke the session the server just issued for this device.
    await send('/auth/logout', { method: 'POST' }, data.accessToken).catch(() => undefined);
    throw new ApiError(403, 'FORBIDDEN', WEB_ONLY_ACCOUNT);
  }

  await storeSession(data);
  return data.user;
}

/**
 * HC-88: POST /auth/register tạo tài khoản khách rồi lưu phiên y như signIn (mobile nhận
 * refreshToken trong body). Server luôn tạo role CUSTOMER nên không cần kiểm role như login.
 */
export async function register(
  input: RegisterInput,
  options: { persist?: boolean } = {},
): Promise<AuthUser> {
  persistRefreshToken = options.persist ?? true;
  const res = await send('/auth/register', { method: 'POST', body: input }, null);
  if (!res.ok) throw await toApiError(res);
  const data = (await res.json()) as AuthResponse;
  await storeSession(data);
  return data.user;
}

/** HC-89: asks the server for a reset link. Always resolves the same way (202), even for unknown emails. */
export async function requestPasswordReset(input: ForgotPasswordInput): Promise<void> {
  const res = await send('/auth/forgot-password', { method: 'POST', body: input }, null);
  if (!res.ok) throw await toApiError(res);
}

/** HC-89: consumes the one-time token from the email link; the server revokes every session. */
export async function resetPasswordWithToken(input: ResetPasswordInput): Promise<void> {
  const res = await send('/auth/reset-password', { method: 'POST', body: input }, null);
  if (!res.ok) throw await toApiError(res);
  // All sessions are revoked (including this device); drop the local copy as well.
  await clearSession();
  emitSession(null);
}

/** HC-89: changes the current user's password and keeps this device signed in. */
export async function changePassword(input: ChangePasswordInput): Promise<void> {
  await api<void>('/auth/change-password', { method: 'POST', body: input });
}

export async function signOut(): Promise<void> {
  signingOut = true;
  try {
    await refreshInFlight?.catch(() => null);
    if (accessToken) await send('/auth/logout', { method: 'POST' }, accessToken);
  } catch {
    // Best effort: the local session is dropped either way and the access token dies in 15 minutes.
  }
  await clearSession();
  signingOut = false;
  emitSession(null);
}

/**
 * Exchanges the stored refresh token for a new pair. Single-flight: two screens refreshing at once
 * would replay the same rotated token and the server would treat it as theft (ADR-0004).
 */
export function refreshSession(): Promise<AuthUser | null> {
  if (signingOut) return Promise.resolve(null);
  refreshInFlight ??= doRefresh().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function doRefresh(): Promise<AuthUser | null> {
  const refreshToken = await readRefreshToken();
  if (!refreshToken) return null;

  let res: Response;
  try {
    res = await send('/auth/refresh', { method: 'POST', body: { refreshToken } }, null);
  } catch {
    // Offline: keep the token for the next attempt instead of signing the user out.
    return null;
  }
  if (!res.ok) {
    // A 5xx (for example a deploy returning 503) is temporary: keep the refresh token so the user
    // can try again instead of having to sign in with their password on every blip.
    if (res.status >= 500) return null;
    await clearSession();
    emitSession(null);
    return null;
  }
  const data = (await res.json()) as AuthResponse;

  // A refresh token issued to an admin (for example from before this check existed) must not keep
  // an admin session on the device, and must not restore it into the customer home screen.
  if (!isAppRole(data.user)) {
    await clearSession();
    emitSession(null);
    return null;
  }

  await storeSession(data);
  return data.user;
}

/** Restores the session on app start (refresh tokens rotate; access tokens last 15 minutes). */
export function restoreSession(): Promise<AuthUser | null> {
  return refreshSession();
}

/** HC-46: kiểm tra còn refresh token đã lưu để mở khóa bằng vân tay/Face ID hay không. */
export async function hasStoredRefreshToken(): Promise<boolean> {
  if (memoryRefreshToken) return true;
  const token = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY).catch(() => null);
  return !!token;
}

/** Authenticated request with one refresh-and-retry on 401, like the web `api()` helper. */
export async function api<T>(
  path: string,
  options: SendOptions & { auth?: boolean; ownerId?: string } = {},
): Promise<T> {
  const { auth = true, ownerId, ...rest } = options;
  if (ownerId && (signingOut || ownerId !== sessionOwner))
    throw new ApiError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã thay đổi.');
  let res = await send(path, rest, auth ? accessToken : null);

  if (res.status === 401 && auth) {
    const user = await refreshSession();
    if (user && (!ownerId || ownerId === sessionOwner)) res = await send(path, rest, accessToken);
  }

  if (!res.ok) throw await toApiError(res);
  // Thao tác không có gì để trả (xác nhận, hủy...) cho thân rỗng: đọc JSON sẽ báo lỗi dù server đã làm xong.
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Current access token, sent in the realtime handshake (lib/realtime). Null when signed out. */
export function getAccessToken(): string | null {
  return accessToken;
}
