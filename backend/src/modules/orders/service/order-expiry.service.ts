/** Hai hạn dùng chung cho worker và tua nhanh. Hạn giữ hàng nhận id đơn mẹ, hạn báo lỗi nhận id đơn con. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { isPayoutDue } from '../domain/report-window';
import { OrderRepository } from '../repository/order.repository';
import { OrderMoneyService } from './order-money.service';
import { OrderPaymentService } from './order-payment.service';

@Injectable()
export class HoldExpiryService {
  constructor(
    private readonly db: PrismaService,
    private readonly payments: OrderPaymentService,
  ) {}

  expireIfDue(id: string, now: Date, tx?: DbClient): Promise<boolean> {
    if (tx) return this.payments.expireIfDue(id, now, tx);
    return this.db.$transaction((client) => this.payments.expireIfDue(id, now, client));
  }
}

@Injectable()
export class ReportExpiryService {
  constructor(
    private readonly db: PrismaService,
    private readonly orders: OrderRepository,
    private readonly money: OrderMoneyService,
  ) {}

  /** `true` khi đơn đã hết hạn báo lỗi và tiền vừa được giải ngân. */
  async expireIfDue(id: string, now: Date, tx?: DbClient): Promise<boolean> {
    if (!tx) return this.db.$transaction((client) => this.expireIfDue(id, now, client));
    const group = await this.orders.lock(id, tx);
    if (!group || !isPayoutDue(group, now)) return false;
    await this.money.release(id, tx);
    return true;
  }
}
