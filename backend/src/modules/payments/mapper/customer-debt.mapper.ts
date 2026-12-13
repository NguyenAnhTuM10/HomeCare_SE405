// Đổi dòng nợ sang hợp đồng API: không trả customerId, technicianId hay phần chia của KTV ra client.
import type { CustomerDebtDetail } from '@homecare/shared';
import type { CustomerDebt } from '../../../generated/prisma/client';

export function toCustomerDebtDetail(debt: CustomerDebt): CustomerDebtDetail {
  return {
    id: debt.id,
    bookingId: debt.bookingId,
    kind: debt.kind,
    amount: debt.amount,
    status: debt.status,
    createdAt: debt.createdAt.toISOString(),
    paidAt: debt.paidAt?.toISOString() ?? null,
  };
}
