import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '../../../lib/api-client';
import { clearAttempt, isFinalRefusal, readAttempt, saveAttempt } from './refund-attempt';

const data = new Map<string, string>();
const store = {
  getItem: (key: string) => data.get(key) ?? null,
  setItem: (key: string, value: string) => void data.set(key, value),
  removeItem: (key: string) => void data.delete(key),
};
const attempt = { key: 'k1', amount: 100_000, reason: 'Thợ làm thiếu' };

describe('refund attempt (HC-61)', () => {
  beforeEach(() => data.clear());

  it('returns the same key after the dialog is reopened, until the attempt is settled', () => {
    saveAttempt(store, 'admin-1', 'payment-1', attempt);
    expect(readAttempt(store, 'admin-1', 'payment-1')).toEqual(attempt);
    clearAttempt(store, 'admin-1', 'payment-1');
    expect(readAttempt(store, 'admin-1', 'payment-1')).toBeNull();
  });

  it('never shares an attempt between payments or admins', () => {
    saveAttempt(store, 'admin-1', 'payment-1', attempt);
    expect(readAttempt(store, 'admin-1', 'payment-2')).toBeNull();
    expect(readAttempt(store, 'admin-2', 'payment-1')).toBeNull();
  });

  it('ignores damaged data', () => {
    data.set('homecare.refund.admin-1.payment-1', '{hỏng');
    expect(readAttempt(store, 'admin-1', 'payment-1')).toBeNull();
  });

  it.each([
    [new ApiError(409, 'REFUND_NOT_ALLOWED', ''), true],
    [new ApiError(400, 'VALIDATION_FAILED', ''), true],
    [new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', ''), false],
    [new ApiError(401, 'UNAUTHENTICATED', ''), false],
    [new ApiError(503, 'DEPENDENCY_UNAVAILABLE', ''), false],
    [new TypeError('Failed to fetch'), false],
  ])('keeps the key unless the server clearly refused (%s)', (error, expected) => {
    expect(isFinalRefusal(error)).toBe(expected);
  });
});
