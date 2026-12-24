/** Repository sau khi trả tiền: giữ chỗ, vận đơn, yêu cầu trả hàng và đánh giá. Mỗi chặng chỉ ghi được một lần. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma, ShipmentStage } from '../../../generated/prisma/client';

const BATCH = 100;

@Injectable()
export class FulfilmentRepository {
  constructor(private readonly db: PrismaService) {}

  // ---- Giữ chỗ ----
  /** Kết thúc giữ chỗ của cả đơn mẹ; trả các dòng vừa đổi để bán hoặc trả lại kho đúng một lần. */
  async closeHolds(orderId: string, status: 'CONSUMED' | 'RELEASED', tx: DbClient) {
    const where = {
      status: 'HELD',
      orderItem: { sellerOrder: { orderId } },
    } satisfies Prisma.ReservationWhereInput;
    const rows = await tx.reservation.findMany({ where });
    await tx.reservation.updateMany({ where, data: { status } });
    return rows;
  }

  /** `true` khi đơn con đang giữ hàng đã bán, tức là còn hàng để trả về kho. */
  async releaseSold(sellerOrderId: string, tx: DbClient) {
    const { count } = await tx.reservation.updateMany({
      where: { orderItem: { sellerOrderId }, status: 'CONSUMED' },
      data: { status: 'RELEASED' },
    });
    return count > 0;
  }

  // ---- Vận đơn ----
  findLastEvent(sellerOrderId: string, tx: DbClient) {
    return tx.shipmentEvent.findFirst({
      where: { sellerOrderId },
      orderBy: { stage: 'desc' },
    });
  }

  findEvent(sellerOrderId: string, stage: ShipmentStage, tx: DbClient) {
    return tx.shipmentEvent.findUnique({
      where: { sellerOrderId_stage: { sellerOrderId, stage } },
    });
  }

  async addEvent(sellerOrderId: string, stage: ShipmentStage, createdAt: Date, tx: DbClient) {
    await tx.shipmentEvent.create({ data: { sellerOrderId, stage, createdAt } });
  }

  async handedOverAt(sellerOrderId: string, tx: DbClient) {
    const row = await tx.orderStatusHistory.findFirst({
      where: { sellerOrderId, action: 'HANDOVER' },
      orderBy: { createdAt: 'desc' },
    });
    return row?.createdAt ?? null;
  }

  /** Đơn đang đi hoặc đang về mà chặng gần nhất đã qua `cutoff`. */
  findShipmentsDue(cutoff: Date) {
    return this.db.sellerOrder.findMany({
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
      take: BATCH,
    });
  }

  // ---- Trả hàng ----
  createReturn(data: Prisma.ReturnRequestUncheckedCreateInput, tx: DbClient) {
    return tx.returnRequest.create({ data });
  }

  updateReturn(sellerOrderId: string, data: Prisma.ReturnRequestUpdateInput, tx: DbClient) {
    return tx.returnRequest.update({ where: { sellerOrderId }, data });
  }

  async findUnansweredReturns(now: Date) {
    const rows = await this.db.returnRequest.findMany({
      where: { status: 'OPEN', respondBy: { lte: now } },
      select: { sellerOrderId: true },
      orderBy: { respondBy: 'asc' },
      take: BATCH,
    });
    return rows.map((row) => row.sellerOrderId);
  }

  // ---- Đánh giá ----
  findReview(sellerOrderId: string, tx: DbClient) {
    return tx.orderReview.findUnique({ where: { sellerOrderId } });
  }

  async createReview(data: Prisma.OrderReviewUncheckedCreateInput, tx: DbClient) {
    await tx.orderReview.create({ data });
  }
}
