import { createHash } from 'node:crypto';

const VIETNAM_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const MAX_LEDGER_ENTRY_AMOUNT = 2_147_483_647;

export function payoutWeekStart(now: Date): string {
  const local = new Date(now.getTime() + VIETNAM_UTC_OFFSET_MS);
  const daysSinceMonday = (local.getUTCDay() + 6) % 7;
  local.setUTCDate(local.getUTCDate() - daysSinceMonday);
  return local.toISOString().slice(0, 10);
}

export function payoutBalanceRevision(weekStart: string, technicianId: string, amount: number) {
  return createHash('sha256').update(`${weekStart}:${technicianId}:${amount}`).digest('hex');
}

export function canTransferPayout(amount: number): boolean {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_LEDGER_ENTRY_AMOUNT;
}
