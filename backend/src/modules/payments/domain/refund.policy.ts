// Trừ phần thu nhập của KTV tương ứng với tỷ lệ hoàn tích lũy để các lần hoàn nhỏ không bị mất phần làm tròn.
export function technicianRefundShare(
  grossEarning: number,
  paid: number,
  previouslyRefunded: number,
  amount: number,
): number {
  const basis = BigInt(grossEarning);
  const paidAmount = BigInt(paid);
  const before = (basis * BigInt(previouslyRefunded)) / paidAmount;
  const after = (basis * BigInt(previouslyRefunded + amount)) / paidAmount;
  return Number(after - before);
}

export function fitsRefundLimit(amount: number, paid: number, alreadyReserved: number): boolean {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= paid - alreadyReserved;
}
