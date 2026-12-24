// Repository: khóa chung cho trả, giao, nhả tiền.
import { Injectable } from '@nestjs/common';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { AppException } from '../../../common/http/app.exception';
@Injectable()
export class OrderRepository {
  // Đọc lại sau khi lấy khóa.
  async lock(id: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM seller_orders WHERE id=${id}::uuid FOR UPDATE`;
    const row = await tx.sellerOrder.findUnique({
      where: { id },
      include: { order: true, orderItems: true, returnRequest: true, orderRefund: true },
    });
    if (!row) throw AppException.notFound();
    return row;
  }
  // Giờ DB sau khi chờ khóa.
  async now(tx: DbClient) {
    return (await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() as now`)[0].now;
  }
}
