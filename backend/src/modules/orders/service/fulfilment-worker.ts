// Worker đẩy vận đơn giả lập và chuyển yêu cầu trả quá 48 giờ cho admin; hạn báo lỗi do OrderWorkerService xử.
// Chỉ đăng ký trong OrdersWorkerModule.
import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ShippingService, LEG_MS } from './shipping.service';
import { ReturnService } from './return.service';

@Injectable()
export class FulfilmentWorker implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(FulfilmentWorker.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;
  constructor(
    private readonly db: PrismaService,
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
    const [{ now }] = await this.db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    const cutoff = new Date(+now - LEG_MS);
    const [shipments, responses] = await Promise.all([
      this.db.sellerOrder.findMany({
        where: {
          OR: [
            {
              status: 'SHIPPING',
              orderStatusHistorys: { some: { action: 'HANDOVER', createdAt: { lte: cutoff } } },
              shipmentEvents: { none: { createdAt: { gt: cutoff } } },
            },
            {
              status: 'DELIVERED',
              returnRequest: { status: 'RETURNING' },
              shipmentEvents: {
                some: { stage: 'RETURNING', createdAt: { lte: cutoff } },
                none: { stage: 'RETURNED' },
              },
            },
          ],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: 100,
      }),
      this.db.returnRequest.findMany({
        where: { status: 'OPEN', respondBy: { lte: now } },
        select: { sellerOrderId: true },
        orderBy: { respondBy: 'asc' },
        take: 100,
      }),
    ]);
    // Mỗi đơn có giao dịch riêng. Một lỗi không làm chậm các đơn còn lại.
    for (const { id } of shipments) await this.processOne(id, () => this.shipping.advance(id, now));
    for (const { sellerOrderId: id } of responses)
      await this.processOne(id, () => this.returns.expireResponse(id));
  }

  private async processOne(id: string, work: () => Promise<unknown>) {
    try {
      await work();
    } catch (error) {
      this.logger.error({ id, error }, 'Không xử lý được đơn đến hạn');
    }
  }
}
