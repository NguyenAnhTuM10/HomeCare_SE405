/**
 * Layer repository HC-128: PaymentReconcileService lấy một lô chung cho lượt thu và nạp.
 * Đánh dấu từng lượt ngay trước QueryDR để không giữ khóa DB khi gọi mạng.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { GatewayQuery } from '../provider/payment-provider';

interface Candidate extends GatewayQuery {
  id: string;
  topUp: boolean;
  lastQueriedAt: Date | null;
}
@Injectable()
export class PaymentReconcileRepository {
  constructor(private readonly prisma: PrismaService) {}

  // HC-128: ưu tiên lượt chưa hỏi, sau đó lượt chờ lâu nhất trên cả hai bảng. VNPay từ chối hỏi lại cùng giao
  // dịch trong 5 phút (mã 94), nên khoảng cách tối thiểu tính theo từng lượt chứ không theo nhịp quét.
  // Lượt đã ghi thu trùng thì cổng đã trả lời dứt khoát, chờ admin hoàn tiền nên không hỏi nữa.
  candidates(provider: string, now: Date) {
    const minuteAgo = new Date(now.getTime() - 60000);
    const fiveMinutesAgo = new Date(now.getTime() - 300000);
    const hourAgo = new Date(now.getTime() - 3600000);
    const dayAgo = new Date(now.getTime() - 86400000);
    return this.prisma.$queryRaw<Candidate[]>`
      SELECT id, top_up AS "topUp", txn_ref AS "txnRef", created_at AS "createdAt",
        provider_txn_no AS "providerTxnNo", last_queried_at AS "lastQueriedAt"
      FROM (
        SELECT id, false AS top_up, txn_ref, created_at, provider_txn_no, last_queried_at
        FROM payments WHERE provider=${provider} AND method='GATEWAY' AND status IN ('PENDING','EXPIRED')
        UNION ALL
        SELECT id, true, txn_ref, created_at, provider_txn_no, last_queried_at
        FROM technician_top_ups WHERE provider=${provider} AND status IN ('PENDING','EXPIRED')
      ) AS attempts
      WHERE created_at BETWEEN ${dayAgo} AND ${minuteAgo}
        AND (last_queried_at IS NULL OR last_queried_at <= ${hourAgo}
          OR (created_at > ${hourAgo} AND last_queried_at <= ${fiveMinutesAgo}))
        AND NOT EXISTS (
          SELECT 1 FROM payment_mismatches m WHERE m.target_id=attempts.id AND m.kind='DOUBLE_PAYMENT')
      ORDER BY last_queried_at ASC NULLS FIRST, created_at, id LIMIT 50`;
  }

  // Hai job chồng nhau không cùng nhận một snapshot. Không đụng lượt đã được IPN xác nhận.
  async claim(row: Candidate, provider: string) {
    const where = {
      id: row.id,
      provider,
      lastQueriedAt: row.lastQueriedAt,
      status: { in: ['PENDING', 'EXPIRED'] as ('PENDING' | 'EXPIRED')[] },
    };
    const data = { lastQueriedAt: new Date() };
    const result = row.topUp
      ? await this.prisma.technicianTopUp.updateMany({ where, data })
      : await this.prisma.payment.updateMany({ where: { ...where, method: 'GATEWAY' }, data });
    return result.count === 1;
  }
}
