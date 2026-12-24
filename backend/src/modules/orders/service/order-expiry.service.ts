// Hai mốc dùng chung cho worker và tua nhanh. Hạn giữ nhận id đơn cha, hạn báo lỗi nhận id đơn con.
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { OrderPaymentService } from './order-payment.service';
import { OrderMoneyService } from './order-money.service';
import { OrderRepository } from '../repository/order.repository';

@Injectable()
export class HoldExpiryService {
  constructor(
    private readonly db: PrismaService,
    private readonly payments: OrderPaymentService,
  ) {}
  expireIfDue(id: string, now: Date, tx?: DbClient): Promise<boolean> {
    if (!tx) return this.db.$transaction((client) => this.expireIfDue(id, now, client));
    return this.closeIfDue(id, now, tx);
  }
  // Cổng PaymentDeadline của M2 giữ nguyên giao dịch kéo hạn và ghi audit.
  expirePayment(id: string, now: Date, tx: DbClient) {
    return this.expireIfDue(id, now, tx);
  }
  private async closeIfDue(id: string, now: Date, tx: DbClient): Promise<boolean> {
    const payment = await this.payments.lockOrder(id, tx);
    if (!payment || payment.status !== 'PENDING' || payment.order.holdUntil > now) return false;
    await this.payments.close(payment, 'EXPIRED', tx);
    return true;
  }
}
@Injectable()
export class ReportExpiryService {
  constructor(
    private readonly db: PrismaService,
    private readonly repo: OrderRepository,
    private readonly money: OrderMoneyService,
  ) {}
  async expireIfDue(id: string, now: Date, tx?: DbClient): Promise<void> {
    if (!tx) return this.db.$transaction((client) => this.expireIfDue(id, now, client));
    const row = await this.repo.lock(id, tx);
    if (
      row.status !== 'DELIVERED' ||
      !row.reportUntil ||
      row.reportUntil > now ||
      row.heldForReturn
    )
      return;
    if (row.returnRequest && row.returnRequest.status !== 'REJECTED') return;
    await this.money.release(id, tx);
  }
}
