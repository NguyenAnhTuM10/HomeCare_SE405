/** Service admin: phân trang đơn con và đối chiếu từng đơn với sổ. */
import { Injectable } from '@nestjs/common';
import type {
  AdminOrderDetail,
  AdminOrderPage,
  AdminOrderQuery,
  ResolveReturn,
} from '@homecare/shared';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { UserDirectoryService } from '../../identity';
import { sellerOrderView } from '../mapper/order.mapper';
import { OrderLedgerRepository } from '../repository/order-ledger.repository';
import { OrderRepository } from '../repository/order.repository';
import { ReturnService } from './return.service';

@Injectable()
export class OrderAdminService {
  constructor(
    private readonly db: PrismaService,
    private readonly orders: OrderRepository,
    private readonly ledgers: OrderLedgerRepository,
    private readonly users: UserDirectoryService,
    private readonly returns: ReturnService,
    private readonly config: AppConfig,
  ) {}

  async list({ limit, cursor, status }: AdminOrderQuery): Promise<AdminOrderPage> {
    const rows = await this.orders.page({ status, before: cursor, take: limit + 1 });
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => sellerOrderView(row, 'ADMIN')),
      nextCursor: rows.length > limit ? page[limit - 1].id : null,
    };
  }

  async detail(id: string): Promise<AdminOrderDetail> {
    // Đọc cùng một ảnh chụp để trạng thái và sổ khớp cả khi vừa hoàn tiền.
    const { row, ledger } = await this.db.$transaction(
      async (tx) => {
        const row = await this.orders.findWithHistory(id, tx);
        if (!row) throw AppException.notFound();
        return { row, ledger: await this.ledgers.listOfSellerOrder(id, row.orderId, tx) };
      },
      { isolationLevel: 'RepeatableRead' },
    );
    const names = await this.users.usersByIds([row.sellerId, row.order.buyerId]);
    return {
      order: sellerOrderView(row, 'ADMIN'),
      buyerName: names.get(row.order.buyerId) ?? 'Người mua',
      sellerName: names.get(row.sellerId) ?? 'Người bán',
      holdUntil: row.order.holdUntil.toISOString(),
      ledger: ledger.map(({ debit, credit, amount, createdAt }) => ({
        debit,
        credit,
        amount,
        createdAt: createdAt.toISOString(),
      })),
      history: row.orderStatusHistorys.map(({ status, returnStatus, action, createdAt }) => ({
        status,
        returnStatus,
        action,
        createdAt: createdAt.toISOString(),
      })),
      demoTools: this.config.get('DEMO_TOOLS'),
    };
  }

  resolve(userId: string, id: string, input: ResolveReturn) {
    return this.returns.resolve(userId, id, input);
  }
}
