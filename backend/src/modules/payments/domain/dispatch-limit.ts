/** Hysteresis: suspension begins below the debt limit and ends only after clearing debt. */
export function nextDispatchSuspended(
  balance: number,
  debtLimit: number,
  suspended: boolean,
): boolean {
  return suspended ? balance < 0 : balance < -debtLimit;
}
