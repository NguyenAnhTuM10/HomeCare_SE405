import type { UserRole } from '@homecare/shared';

/** What the global JwtAuthGuard attaches to `req.user` for every authenticated request. */
export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  /** Session id (sid claim) — used to log out exactly this device */
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export const REFRESH_COOKIE = 'hc_rt';
/** Cookie is only ever sent to the auth endpoints, never to the rest of the API. */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export const redisKeys = {
  /** Số lượt nhập lại mật khẩu cho thao tác nhạy cảm, theo tài khoản. */
  passwordConfirmAttempts: (userId: string) => `auth:password-confirm:${userId}`,
  /** Present while a revoked session's access tokens may still be unexpired */
  revokedSession: (sid: string) => `auth:revoked-sid:${sid}`,
  /** Prefix of the per-(identifier, IP) counter keys; the admin clear needs it to build them. */
  loginFailurePairPrefix: (normalizedIdentifier: string) =>
    `auth:login-fail:pair:${normalizedIdentifier}:`,
  /**
   * Failed logins for one (identifier, IP) pair. Pass the output of normalizeLoginIdentifier() —
   * the same value used to look the account up. Its own key (not a hash field) so a failure from
   * one IP never extends the TTL of another pair's counter.
   */
  loginFailuresPair: (normalizedIdentifier: string, ip: string) =>
    `auth:login-fail:pair:${normalizedIdentifier}:${ip}`,
  /** Set of client IPs that have a pair counter for this identifier (admin clear needs no SCAN). */
  loginFailurePairsOf: (normalizedIdentifier: string) =>
    `auth:login-fail:pairs:${normalizedIdentifier}`,
  /** Failed logins from one IP, whatever identifier was tried (password spraying). */
  loginFailuresByIp: (ip: string) => `auth:login-fail:ip:${ip}`,
  /** Total failed logins for one account from every IP in the same window. */
  loginAccountSlot: (identifier: string) => `auth:login-slot:${identifier}`,
  loginFailuresByAccount: (normalizedIdentifier: string) =>
    `auth:login-fail:acct:${normalizedIdentifier}`,
};

/** Failures allowed for one (identifier, IP) pair before that pair is locked. */
export const LOGIN_MAX_FAILURES = 5;
/** Failures allowed from one IP before the whole IP is throttled (many accounts, one source). */
export const LOGIN_MAX_FAILURES_PER_IP = 20;
/**
 * Failures allowed for one account from ALL IPs before logins for that account are slowed down.
 * Beyond this the API adds a delay instead of returning 429: a distributed attacker must not be
 * able to lock the real owner out (that was the bug this whole change fixes).
 */
export const LOGIN_MAX_FAILURES_PER_ACCOUNT = 40;
/** Extra delay applied per login once the account-wide cap is reached. */
export const LOGIN_ACCOUNT_DELAY_MS = 1000;
/** Every counter expires 15 minutes after its own last failure. */
export const LOGIN_LOCK_SECONDS = 15 * 60;
/** Bucket for requests whose client IP is unknown; keeps the shape of the counters total. */
export const UNKNOWN_IP = 'unknown';
