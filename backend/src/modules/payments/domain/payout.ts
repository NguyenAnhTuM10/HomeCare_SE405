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

export function payoutAmount(available: number): number {
  if (!Number.isSafeInteger(available) || available <= 0) return 0;
  // Số dư lớn hơn một bút toán Int tiếp tục khả dụng ở đợt sau.
  return Math.min(available, MAX_LEDGER_ENTRY_AMOUNT);
}
