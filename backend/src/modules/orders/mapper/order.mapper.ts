/** Dựng đơn hàng cho từng vai: chỉ đọc bản chụp lúc đặt, không nối lại tin đã ẩn và không trả id tài khoản. */
import {
  homeCategorySchema,
  itemSellerSchema,
  type OrderLineView,
  type PurchaseOrder,
  type SellerOrderView,
} from '@homecare/shared';
import { z } from 'zod';
import { refOf } from '../../../common/market/item-ref';
import type { PurchaseRow, SaleRow } from '../repository/order.repository';
import { eventView, returnView } from './fulfilment.mapper';

const recipient = z.object({ name: z.string(), addressText: z.string() });

/** Tên các món trong một đơn con, dùng cho thông báo và ví. */
export const itemTitles = (items: { title: string }[]) => items.map((i) => i.title).join(', ');

function lineView(item: SaleRow['orderItems'][number]): OrderLineView {
  return {
    ref: refOf(item)!,
    variantId: item.variantId,
    qty: item.qty,
    unitPrice: item.unitPrice,
    title: item.title,
    category: homeCategorySchema.parse(item.category),
    variantLabel: item.variantLabel,
    // Tin đồ cũ bán xong là ẩn, sản phẩm có thể bị gỡ: ảnh trong đơn đọc theo quyền của đơn.
    photoPath: item.photoKey ? `/orders/items/${item.id}/photo` : null,
  };
}

export function sellerOrderView(row: SaleRow, myRole: SellerOrderView['myRole']): SellerOrderView {
  const { order, orderReview: review, returnRequest } = row;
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
    items: row.orderItems.map(lineView),
    trackingNo: row.trackingNo,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    reportUntil: row.reportUntil?.toISOString() ?? null,
    events: row.shipmentEvents.map(eventView),
    returnRequest: returnRequest && returnView(returnRequest),
    review: review && {
      rating: review.rating,
      ...(review.comment ? { comment: review.comment } : {}),
    },
    refund: refund
      ? { amount: refund.amount, status: refund.status, toWallet: refund.toWallet }
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function purchaseView(order: PurchaseRow): PurchaseOrder {
  const payment = order.orderPayment!;
  const payable = payment.status === 'PENDING' && order.holdUntil > new Date();
  return {
    id: order.id,
    total: order.total,
    holdUntil: order.holdUntil.toISOString(),
    paymentUrl: payable ? payment.paymentUrl : null,
    paymentStatus: payment.status,
    groups: order.sellerOrders.map((row) => sellerOrderView({ ...row, order }, 'BUYER')),
    createdAt: order.createdAt.toISOString(),
  };
}
