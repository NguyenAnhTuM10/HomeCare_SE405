/** Worker quét lại hạn trong database để không mất việc khi khởi động lại hoặc khi worker khác đã xử lý. */
import { Injectable, Logger, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { OrderPaymentRepository } from '../repository/order-payment.repository';
import { OrderRepository } from '../repository/order.repository';
import { HoldExpiryService, ReportExpiryService } from '../service/order-expiry.service';
import { OrderRefundService } from '../service/order-refund.service';

const BATCH = 50;

@Injectable()
export class OrderWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderWorkerService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(
    private readonly orders: OrderRepository,
    private readonly payments: OrderPaymentRepository,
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
        this.orders.findExpiredHolds(now, BATCH),
        this.orders.findReportsDue(now, BATCH),
        this.payments.findDueRefunds(now, BATCH),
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
