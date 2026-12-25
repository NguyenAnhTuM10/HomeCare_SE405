/**
 * Worker đẩy vận đơn giả lập và chuyển yêu cầu trả quá 48 giờ cho admin; hạn báo lỗi do OrderWorkerService xử.
 * Chỉ đăng ký trong OrdersWorkerModule.
 */
import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { FulfilmentRepository } from '../repository/fulfilment.repository';
import { OrderRepository } from '../repository/order.repository';
import { ReturnService } from '../service/return.service';
import { LEG_MS, ShippingService } from '../service/shipping.service';

@Injectable()
export class FulfilmentWorker implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(FulfilmentWorker.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;
  constructor(
    private readonly orders: OrderRepository,
    private readonly fulfilment: FulfilmentRepository,
    private readonly shipping: ShippingService,
    private readonly returns: ReturnService,
  ) {}
  onModuleInit() {
    void this.poll();
  }
  onApplicationShutdown() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async poll() {
    try {
      await this.runOnce();
    } catch (error) {
      this.logger.error(error);
    } finally {
      if (!this.stopped) this.timer = setTimeout(() => void this.poll(), 60000);
    }
  }

  async runOnce() {
    const now = await this.orders.now();
    const [shipments, unanswered] = await Promise.all([
      this.fulfilment.findShipmentsDue(new Date(+now - LEG_MS)),
      this.fulfilment.findUnansweredReturns(now),
    ]);
    // Mỗi đơn có giao dịch riêng. Một lỗi không làm chậm các đơn còn lại.
    for (const { id } of shipments) await this.processOne(id, () => this.shipping.advance(id, now));
    for (const id of unanswered) await this.processOne(id, () => this.returns.expireResponse(id));
  }

  private async processOne(id: string, work: () => Promise<unknown>) {
    try {
      await work();
    } catch (error) {
      this.logger.error({ id, error }, 'Không xử lý được đơn đến hạn');
    }
  }
}
