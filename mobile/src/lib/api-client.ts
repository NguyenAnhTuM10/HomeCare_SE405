import type { ApiErrorBody, AuthResponse, AuthUser, ErrorCode, LoginInput } from '@homecare/shared';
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

let accessToken: string | null = null;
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
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
}

async function send(
  path: string,
  { method = 'GET', body }: SendOptions,
  token: string | null,
): Promise<Response> {
  try {
    return await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        // ADR-0004: mobile clients get the refresh token in the body (web uses a cookie).
        'x-client-type': 'mobile',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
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

async function readRefreshToken(): Promise<string | null> {
  if (memoryRefreshToken) return memoryRefreshToken;
  return SecureStore.getItemAsync(REFRESH_TOKEN_KEY).catch(() => null);
}

async function storeSession(data: AuthResponse): Promise<void> {
  accessToken = data.accessToken;
  if (!data.refreshToken) return;
  if (persistRefreshToken) {
    memoryRefreshToken = null;
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, data.refreshToken).catch(() => undefined);
  } else {
    // "Ghi nhớ đăng nhập" off: the session ends when the app process does.
    memoryRefreshToken = data.refreshToken;
    await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => undefined);
  }
}

async function clearSession(): Promise<void> {
  accessToken = null;
  memoryRefreshToken = null;
  await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => undefined);
}

/** POST /auth/login. Tokens are stored before returning; the caller checks the role. */
export async function signIn(
  input: LoginInput,
  options: { persist?: boolean } = {},
): Promise<AuthUser> {
  persistRefreshToken = options.persist ?? true;
  const res = await send('/auth/login', { method: 'POST', body: input }, null);
  if (!res.ok) throw await toApiError(res);
  const data = (await res.json()) as AuthResponse;
  await storeSession(data);
  return data.user;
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
    await clearSession();
    emitSession(null);
    return null;
  }
  const data = (await res.json()) as AuthResponse;
  await storeSession(data);
  return data.user;
}

/** Restores the session on app start (refresh tokens rotate; access tokens last 15 minutes). */
export function restoreSession(): Promise<AuthUser | null> {
  return refreshSession();
}

/** Authenticated request with one refresh-and-retry on 401, like the web `api()` helper. */
export async function api<T>(
  path: string,
  options: SendOptions & { auth?: boolean } = {},
): Promise<T> {
  const { auth = true, ...rest } = options;
  let res = await send(path, rest, auth ? accessToken : null);

  if (res.status === 401 && auth) {
    const user = await refreshSession();
    if (user) res = await send(path, rest, accessToken);
  }

  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
