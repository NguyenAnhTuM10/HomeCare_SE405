import type { CreatePaymentResponse } from '@homecare/shared';

export function warningLevel(balance: number, limit: number, suspended: boolean) {
  if (suspended) return 'suspended';
  if (balance >= 0) return 'clear';
  return -balance >= Math.abs(limit) * 0.8 ? 'near' : 'debt';
}

export function canOpenCheckout(
  session: Pick<CreatePaymentResponse, 'status' | 'expiresAt'>,
  now = Date.now(),
) {
  return session.status === 'PENDING' && Date.parse(session.expiresAt) > now;
}
