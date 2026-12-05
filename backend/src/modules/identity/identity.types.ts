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
  /** Present while a revoked session's access tokens may still be unexpired */
  revokedSession: (sid: string) => `auth:revoked-sid:${sid}`,
  /**
   * Redis hash of failed logins for one account, field = client IP, value = failures.
   * Pass the output of normalizeLoginIdentifier() — the same value used to look the account up.
   * Counting per (identifier, IP) means an attacker on one IP can never lock the owner out.
   */
  loginFailuresByIdentifier: (normalizedIdentifier: string) =>
    `auth:login-fail:id:${normalizedIdentifier}`,
  /** Failed logins from one IP, whatever identifier was tried (password spraying). */
  loginFailuresByIp: (ip: string) => `auth:login-fail:ip:${ip}`,
};

/** Failures allowed for one (identifier, IP) pair before that pair is locked. */
export const LOGIN_MAX_FAILURES = 5;
/** Failures allowed from one IP before the whole IP is throttled (many accounts, one source). */
export const LOGIN_MAX_FAILURES_PER_IP = 20;
/** Both counters expire 15 minutes after the last failure. */
export const LOGIN_LOCK_SECONDS = 15 * 60;
/** Bucket for requests whose client IP is unknown; keeps the shape of the counters total. */
export const UNKNOWN_IP = 'unknown';
