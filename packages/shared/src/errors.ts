/**
 * Stable machine-readable error codes. The API always answers errors as
 * `ApiErrorBody`; clients branch on `code`, never on the (Vietnamese) message.
 */
export const ErrorCode = {
  BOOKING_INVALID_TRANSITION: 'BOOKING_INVALID_TRANSITION',
  BOOKING_TRANSITION_FORBIDDEN: 'BOOKING_TRANSITION_FORBIDDEN',
  BOOKING_REASON_REQUIRED: 'BOOKING_REASON_REQUIRED',
  BOOKING_GUARD_FAILED: 'BOOKING_GUARD_FAILED',
  BOOKING_VERSION_CONFLICT: 'BOOKING_VERSION_CONFLICT',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL: 'INTERNAL',

  AUTH_INVALID_CREDENTIALS: 'AUTH_INVALID_CREDENTIALS',
  AUTH_EMAIL_TAKEN: 'AUTH_EMAIL_TAKEN',
  AUTH_ACCOUNT_LOCKED: 'AUTH_ACCOUNT_LOCKED',
  AUTH_REFRESH_INVALID: 'AUTH_REFRESH_INVALID',
  AUTH_REFRESH_REUSED: 'AUTH_REFRESH_REUSED',
  TECHNICIAN_PROFILE_MISSING: 'TECHNICIAN_PROFILE_MISSING',
  TECHNICIAN_AVAILABILITY_NONE: 'TECHNICIAN_AVAILABILITY_NONE',
  CATALOG_SERVICE_NOT_FOUND: 'CATALOG_SERVICE_NOT_FOUND',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ApiErrorBody {
  statusCode: number;
  code: ErrorCode;
  message: string;
  /** Field-level validation issues, when code = VALIDATION_FAILED */
  details?: Array<{ path: string; message: string }>;
  /** Correlates with the server log line (x-request-id) */
  requestId?: string;
}
