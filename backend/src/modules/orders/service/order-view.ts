// Mapper: chỉ đọc bản chụp, không nối lại tin đã ẩn và không trả id tài khoản.
import {
  homeCategorySchema,
  itemSellerSchema,
  type PurchaseOrder,
  type SellerOrderView,
} from '@homecare/shared';
import type { Prisma } from '../../../generated/prisma/client';
import { z } from 'zod';

const details = {
  orderItems: { orderBy: { id: 'asc' } },
  orderRefund: true,
  orderReview: true,
  shipmentEvents: { orderBy: { createdAt: 'asc' } },
  returnRequest: true,
} as const;
const parent = {
  orderPayment: { include: { orderRefunds: { where: { sellerOrderId: null } } } },
} as const;
export const saleInclude = { ...details, order: { include: parent } } as const;
export const purchaseInclude = {
  ...parent,
  sellerOrders: { include: details, orderBy: { id: 'asc' } },
} as const;
type Sale = Prisma.SellerOrderGetPayload<{ include: typeof saleInclude }>;
type Purchase = Prisma.OrderGetPayload<{ include: typeof purchaseInclude }>;
const recipient = z.object({ name: z.string(), addressText: z.string() });

/** Tên các món trong một đơn con, dùng cho thông báo và ví. */
export const itemTitles = (items: { title: string }[]) => items.map((i) => i.title).join(', ');

export function sellerOrderView(row: Sale, myRole: SellerOrderView['myRole']): SellerOrderView {
  const { order, orderReview: review, returnRequest: r } = row;
  // Tiền tới sau khi đã hủy đơn thì hoàn cả đơn mẹ, không gắn với đơn con nào.
  const refund = row.orderRefund ?? order.orderPayment?.orderRefunds[0];
  const paid = !!order.orderPayment?.paidAt && !order.orderPayment.orderRefunds.length;
  return {
    id: row.id,
    orderId: row.orderId,
    channel: row.channel,
    status: row.status,
    myRole,
    seller: itemSellerSchema.parse(
      row.sellerSnapshot ?? { name: 'Người bán', publicId: null, shopId: null },
    ),
    recipient: myRole !== 'BUYER' && paid ? recipient.parse(order.address) : null,
    subtotal: row.subtotal,
    shipping: row.shipping,
    protection: row.protection,
    total: row.total,
    sellerNet: myRole === 'BUYER' ? null : row.sellerNet,
    items: row.orderItems.map((i) => ({
      ref: i.listingId
        ? { kind: 'LISTING', id: i.listingId }
        : { kind: 'PRODUCT', id: i.productId! },
      variantId: i.variantId,
      qty: i.qty,
      unitPrice: i.unitPrice,
      title: i.title,
      category: homeCategorySchema.parse(i.category),
      variantLabel: i.variantLabel,
      // Tin đồ cũ bán xong là ẩn, sản phẩm có thể bị gỡ: ảnh trong đơn đọc theo quyền của đơn.
      photoPath: i.photoKey ? `/orders/items/${i.id}/photo` : null,
    })),
    trackingNo: row.trackingNo,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    reportUntil: row.reportUntil?.toISOString() ?? null,
    events: row.shipmentEvents.map((e) => ({
      stage: e.stage,
      note: e.note,
      createdAt: e.createdAt.toISOString(),
    })),
    returnRequest: r
      ? {
          id: r.id,
          reason: r.reason,
          note: r.note,
          photoKeys: r.photoKeys,
          status: r.status,
          respondBy: r.respondBy.toISOString(),
          decisionNote: r.decisionNote,
        }
      : null,
    review: review
      ? { rating: review.rating, ...(review.comment ? { comment: review.comment } : {}) }
      : null,
    refund: refund ? { amount: refund.amount, status: refund.status } : null,
    createdAt: row.createdAt.toISOString(),
  };
}
export function purchaseView(order: Purchase): PurchaseOrder {
  const p = order.orderPayment!;
  return {
    id: order.id,
    total: order.total,
    holdUntil: order.holdUntil.toISOString(),
    paymentUrl: p.status === 'PENDING' && order.holdUntil > new Date() ? p.paymentUrl : null,
    paymentStatus: p.status,
    groups: order.sellerOrders.map((row) => sellerOrderView({ ...row, order }, 'BUYER')),
    createdAt: order.createdAt.toISOString(),
  };
}
