// Service admin: phân trang đơn con và đối chiếu từng đơn với sổ.
import { Injectable } from '@nestjs/common';
import type {
  AdminOrderDetail,
  AdminOrderPage,
  AdminOrderQuery,
  ResolveReturn,
} from '@homecare/shared';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { FulfilmentService } from './fulfilment.service';
import { saleInclude, sellerOrderView } from './order-view';
import { ReturnService } from './return.service';

@Injectable()
export class OrderAdminService {
  constructor(
    private readonly flow: FulfilmentService,
    private readonly returns: ReturnService,
    private readonly config: AppConfig,
  ) {}

  async list(_userId: string, { limit, cursor, status }: AdminOrderQuery): Promise<AdminOrderPage> {
    const rows = await this.flow.db.sellerOrder.findMany({
      where: { status, id: cursor ? { lt: cursor } : undefined },
      orderBy: { id: 'desc' },
      take: limit + 1,
      include: saleInclude,
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => sellerOrderView(row, 'ADMIN')),
      nextCursor: rows.length > limit ? page[limit - 1].id : null,
    };
  }

  async detail(id: string): Promise<AdminOrderDetail> {
    // Đọc cùng một ảnh chụp để trạng thái và sổ khớp cả khi vừa hoàn tiền.
    const { row, ledger } = await this.flow.db.$transaction(
      async (tx) => {
        const row = await tx.sellerOrder.findUnique({
          where: { id },
          include: {
            ...saleInclude,
            orderStatusHistorys: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          },
        });
        if (!row) throw AppException.notFound();
        // Bao gồm bút toán chung của lần thu, không lấy phần riêng của đơn con khác.
        const ledger = await tx.orderLedgerEntry.findMany({
          where: {
            OR: [{ sellerOrderId: id }, { sellerOrderId: null, payment: { orderId: row.orderId } }],
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
        return { row, ledger };
      },
      { isolationLevel: 'RepeatableRead' },
    );
    const names = await this.flow.users.usersByIds([row.sellerId, row.order.buyerId]);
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
