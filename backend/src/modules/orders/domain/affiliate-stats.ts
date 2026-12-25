/** Số liệu tiếp thị từ các khoản hoa hồng. Một đơn mua hai phân loại có hai khoản hoa hồng nhưng vẫn là một đơn. */
export type CommissionFact = {
  sellerOrderId: string;
  amount: number;
  status: 'PENDING' | 'AVAILABLE';
};

export function commissionStats(facts: CommissionFact[]) {
  const sum = (rows: CommissionFact[]) => rows.reduce((total, { amount }) => total + amount, 0);
  return {
    orders: new Set(facts.map((fact) => fact.sellerOrderId)).size,
    /** Gồm cả khoản đang chờ hết hạn báo lỗi. */
    earned: sum(facts),
    /** Chỉ khoản đã về ví người giới thiệu; đơn còn trả hàng được thì chưa tính là đã trả. */
    paid: sum(facts.filter((fact) => fact.status === 'AVAILABLE')),
  };
}

export function groupBy<T>(rows: T[], keyOf: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);
  return groups;
}
