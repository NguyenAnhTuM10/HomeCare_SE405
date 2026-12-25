// Cổng thu đơn chợ. Payments xác thực bằng chứng, orders giữ khóa và quản lý sổ riêng.
import type { DbClient } from '../../common/prisma/prisma.service';
import type { GatewayResult } from './domain/gateway-result';
import type { FinalStatus, SettlementTarget } from './domain/settlement.policy';
import type { GatewayQuery } from './provider/payment-provider';
export const ORDER_PAYMENT_TARGET = Symbol('ORDER_PAYMENT_TARGET');
export interface OrderPaymentTarget {
  lock(
    txnRef: string,
    provider: string,
    tx: DbClient,
  ): Promise<(SettlementTarget & { id: string; orderId: string }) | null>;
  apply(id: string, result: GatewayResult, status: FinalStatus, tx: DbClient): Promise<void>;
  candidates(provider: string, now: Date): Promise<OrderCandidate[]>;
  claim(row: OrderCandidate, provider: string): Promise<boolean>;
}
export interface OrderCandidate extends GatewayQuery {
  id: string;
  lastQueriedAt: Date | null;
  order: true;
}
