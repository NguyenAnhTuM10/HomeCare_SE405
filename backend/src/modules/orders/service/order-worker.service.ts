// Worker quét lại hạn trong DB để không mất việc khi khởi động lại hoặc khi worker khác đã xử lý.
import { Injectable, Logger, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { HoldExpiryService, ReportExpiryService } from './order-expiry.service';
import { OrderRefundService } from './order-refund.service';

@Injectable()
export class OrderWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderWorkerService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(
    private readonly db: PrismaService,
    private readonly holds: HoldExpiryService,
    private readonly reports: ReportExpiryService,
    private readonly refunds: OrderRefundService,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.scan(), 15000);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async scan(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const [orders, groups, refunds] = await Promise.all([
        this.db.order.findMany({
          where: { holdUntil: { lte: now }, orderPayment: { status: 'PENDING' } },
          select: { id: true },
          orderBy: { holdUntil: 'asc' },
          take: 50,
        }),
        this.db.sellerOrder.findMany({
          where: {
            status: 'DELIVERED',
            heldForReturn: false,
            reportUntil: { lte: now },
            OR: [{ returnRequest: null }, { returnRequest: { status: 'REJECTED' } }],
          },
          select: { id: true },
          orderBy: { reportUntil: 'asc' },
          take: 50,
        }),
        this.db.orderRefund.findMany({
          where: { status: 'PENDING', nextAttemptAt: { lte: now } },
          select: { id: true },
          orderBy: { nextAttemptAt: 'asc' },
          take: 50,
        }),
      ]);
      await Promise.all([
        this.each(orders, (id) => this.holds.expireIfDue(id, now)),
        this.each(groups, (id) => this.reports.expireIfDue(id, now)),
        this.each(refunds, (id) => this.refunds.process(id, now)),
      ]);
    } catch {
      this.logger.error('Không quét được hạn đơn hàng');
    } finally {
      this.running = false;
    }
  }
  private async each(rows: { id: string }[], run: (id: string) => Promise<unknown>) {
    for (const { id } of rows) {
      try {
        await run(id);
      } catch {
        this.logger.error('Không xử lý được đơn hoặc khoản hoàn ' + id);
      }
    }
  }
}
