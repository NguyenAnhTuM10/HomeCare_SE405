/**
 * Hợp đồng đơn hàng (docs/specs/market.md mục 6). Giá app gửi lên chỉ để phát hiện đã đổi giá, server luôn tự tính.
 * Không trả id tài khoản: người bán hiện qua `itemSellerSchema`, người mua chỉ hiện tên và địa chỉ nhận cho người bán.
 */
import { z } from 'zod';
import { publicPersonSchema } from './social';
import {
  homeCategorySchema,
  itemRefSchema,
  itemSellerSchema,
  marketItemCardSchema,
} from './market';
import { withdrawalViewSchema } from './wallet';
const id = z.uuid().toLowerCase(),
  money = z.number().int().min(0).max(2147483647),
  time = z.iso.datetime(),
  note = z.string().trim().min(1).max(1000);
const line = {
  ref: itemRefSchema.extend({ id }),
  variantId: id.nullable(),
  qty: z.number().int().min(1).max(999),
  seenPrice: money,
  // Phiên bản khách thấy khi chọn phân loại, kho kiểm lại lúc đặt.
  version: z.number().int().positive().optional(),
};
export const sellerOrderStatusSchema = z.enum([
  'PENDING_PAYMENT',
  'AWAITING_PICKUP',
  'SHIPPING',
  'DELIVERED',
  'COMPLETED',
  'CANCELLED',
  'RETURNED',
]);
export type SellerOrderStatus = z.infer<typeof sellerOrderStatusSchema>;
export const orderChannelSchema = z.enum(['SHOP', 'RESALE']);
export type OrderChannel = z.infer<typeof orderChannelSchema>;
export const returnStatusSchema = z.enum([
  'OPEN',
  'REVIEWING',
  'RETURNING',
  'REFUNDING',
  'REFUNDED',
  'REJECTED',
]);
export type ReturnStatus = z.infer<typeof returnStatusSchema>;
export const returnReasonSchema = z.enum([
  'WRONG_ITEM',
  'COUNTERFEIT',
  'DEFECT',
  'DAMAGED_IN_TRANSIT',
  'CHANGE_OF_MIND',
]);
export type ReturnReason = z.infer<typeof returnReasonSchema>;
const sellerFaultReasons: readonly ReturnReason[] = ['WRONG_ITEM', 'COUNTERFEIT', 'DEFECT'];
/** Phí giao hai chiều người bán chịu khi hàng bị trả do lỗi của họ; lý do khác là 0 (market.md mục 6). */
export const sellerReturnFee = (reason: ReturnReason, shipping: number) =>
  sellerFaultReasons.includes(reason) ? shipping * 2 : 0;
export const cartLineSchema = z
  .strictObject(line)
  .refine((x) => (x.ref.kind === 'LISTING' ? x.qty === 1 && !x.variantId : !!x.variantId));
export type CartLine = z.infer<typeof cartLineSchema>;
export const orderCartSchema = z.array(z.strictObject({ ...line, id, card: marketItemCardSchema }));
export type OrderCart = z.infer<typeof orderCartSchema>;
export const orderCheckoutSchema = z
  .strictObject({ addressId: id, items: z.array(cartLineSchema).min(1).max(50) })
  .refine((x) => new Set(x.items.map((i) => i.variantId ?? i.ref.id)).size === x.items.length);
export type OrderCheckout = z.infer<typeof orderCheckoutSchema>;
export const orderLineViewSchema = z.strictObject({
  ref: line.ref,
  variantId: line.variantId,
  qty: line.qty,
  title: z.string(),
  variantLabel: z.string().nullable(),
  category: homeCategorySchema,
  photoPath: z.string().nullable(),
  unitPrice: money,
});
export type OrderLineView = z.infer<typeof orderLineViewSchema>;
export const sellerQuoteSchema = z.strictObject({
  seller: itemSellerSchema,
  channel: orderChannelSchema,
  items: z.array(orderLineViewSchema),
  subtotal: money,
  shipping: money,
  protection: money,
  total: money,
});
export type SellerQuote = z.infer<typeof sellerQuoteSchema>;
export const orderPreviewSchema = z.strictObject({
  groups: z.array(sellerQuoteSchema),
  total: money,
});
export type OrderPreview = z.infer<typeof orderPreviewSchema>;
export const shipmentEventViewSchema = z.strictObject({
  stage: z.enum(['PICKED_UP', 'IN_TRANSIT', 'DELIVERED', 'RETURNING', 'RETURNED']),
  createdAt: time,
  note: z.string().nullable(),
});
export type ShipmentEventView = z.infer<typeof shipmentEventViewSchema>;
export const openReturnSchema = z.strictObject({
  reason: returnReasonSchema,
  note,
  photoKeys: z.array(z.string().min(1).max(300)).min(1).max(6),
});
export type OpenReturn = z.infer<typeof openReturnSchema>;
export const returnViewSchema = openReturnSchema.extend({
  id,
  status: returnStatusSchema,
  respondBy: time,
  decisionNote: z.string().nullable(),
});
export type ReturnView = z.infer<typeof returnViewSchema>;
export const returnReplySchema = z.strictObject({
  action: z.enum(['ACCEPT', 'DISPUTE', 'RECEIVED']),
  note,
});
export type ReturnReply = z.infer<typeof returnReplySchema>;
export const orderReviewInputSchema = z.strictObject({
  rating: z.number().int().min(1).max(5),
  comment: note.optional(),
});
export type OrderReviewInput = z.infer<typeof orderReviewInputSchema>;
export const sellerOrderViewSchema = sellerQuoteSchema.extend({
  id,
  orderId: id,
  // Người đang xem là bên nào của đơn con này.
  myRole: z.enum(['BUYER', 'SELLER', 'ADMIN']),
  // Chỉ có giá trị với người bán và admin, từ lúc đơn đã trả tiền.
  recipient: z.strictObject({ name: z.string(), addressText: z.string() }).nullable(),
  status: sellerOrderStatusSchema,
  trackingNo: z.string().nullable(),
  events: z.array(shipmentEventViewSchema),
  deliveredAt: time.nullable(),
  reportUntil: time.nullable(),
  returnRequest: returnViewSchema.nullable(),
  review: orderReviewInputSchema.nullable(),
  refund: z
    .strictObject({
      amount: money,
      status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED']),
      /** true: tiền vào Ví trong app; false: hoàn qua cổng đã thanh toán. */
      toWallet: z.boolean(),
    })
    .nullable(),
  sellerNet: money.nullable(),
  createdAt: time,
});
export type SellerOrderView = z.infer<typeof sellerOrderViewSchema>;
export const purchaseOrderSchema = z.strictObject({
  id,
  total: money,
  holdUntil: time,
  paymentUrl: z.string().nullable(),
  paymentStatus: z.string(),
  groups: z.array(sellerOrderViewSchema),
  createdAt: time,
});
export type PurchaseOrder = z.infer<typeof purchaseOrderSchema>;
const walletPart = z.strictObject({ available: z.number().int(), pending: z.number().int() });
/** Số dư trong app, chưa rút được. `sales` có thể âm khi người bán phải chịu phí trả hàng. */
export const orderWalletSchema = z.strictObject({
  /** Rút được ngay: tiền bán + hoa hồng + tiền hoàn - đã rút. Âm khi người bán còn nợ phí trả hàng. */
  available: z.number().int(),
  sales: walletPart,
  commission: walletPart,
  /** Tiền hoàn từ khiếu nại dịch vụ và trả hàng; vào ví ngay nên không có phần chờ. */
  refunds: walletPart,
  entries: z.array(
    z.strictObject({
      kind: z.enum([
        'SALE',
        'COMMISSION',
        'RETURN_COST',
        'REFUND',
        'WITHDRAWAL',
        'WITHDRAWAL_RETURN',
      ]),
      // null với hoa hồng (người giới thiệu không xem được đơn của người khác), tiền hoàn và tiền rút.
      sellerOrderId: id.nullable(),
      title: z.string(),
      amount: z.number().int(),
      status: z.enum(['PENDING', 'AVAILABLE', 'CANCELLED']),
      createdAt: time,
    }),
  ),
  /** Các yêu cầu rút gần nhất, mới nhất trước. */
  withdrawals: z.array(withdrawalViewSchema),
});
export type OrderWallet = z.infer<typeof orderWalletSchema>;
export const adminOrderQuerySchema = z.strictObject({
  status: sellerOrderStatusSchema.optional(),
  cursor: id.optional(),
  limit: z.coerce.number().int().positive().max(100).default(30),
});
export type AdminOrderQuery = z.infer<typeof adminOrderQuerySchema>;
export const adminOrderPageSchema = z.strictObject({
  items: z.array(sellerOrderViewSchema),
  nextCursor: id.nullable(),
});
export type AdminOrderPage = z.infer<typeof adminOrderPageSchema>;
export const resolveReturnSchema = z.strictObject({
  action: z.enum(['APPROVE', 'REJECT', 'CONFIRM_RECEIPT']),
  note,
});
export type ResolveReturn = z.infer<typeof resolveReturnSchema>;
export const orderDeadlineSchema = z.strictObject({
  deadline: z.enum(['PAYMENT', 'REPORT', 'RESPONSE']),
});
export type OrderDeadline = z.infer<typeof orderDeadlineSchema>;
export const advanceShipmentSchema = z.strictObject({});
export type AdvanceShipment = z.infer<typeof advanceShipmentSchema>;

/** `GET /admin/orders/:id`: đối chiếu một đơn con, gồm sổ kép và lịch sử. */
export const adminOrderDetailSchema = z.strictObject({
  order: sellerOrderViewSchema,
  buyerName: z.string(),
  sellerName: z.string(),
  holdUntil: time,
  ledger: z.array(
    z.strictObject({ debit: z.string(), credit: z.string(), amount: money, createdAt: time }),
  ),
  history: z.array(
    z.strictObject({
      status: sellerOrderStatusSchema,
      returnStatus: returnStatusSchema.nullable(),
      action: z.string(),
      createdAt: time,
    }),
  ),
  // true khi server bật DEMO_TOOLS: web hiện bảng tua nhanh.
  demoTools: z.boolean(),
});
export type AdminOrderDetail = z.infer<typeof adminOrderDetailSchema>;

/** Phí HomeCare thu của người bán khi đơn hoàn tất, tính trên tiền hàng (docs/specs/market.md mục 6). */
export const PLATFORM_FEE_PERCENT = 3;

/** `GET /orders/affiliate`: trang quản lý tiếp thị liên kết của chính người gọi. Lượt bấm và đơn tính trong 30 ngày. */
export const AFFILIATE_DAYS = 30;
const count = z.number().int().nonnegative();
export const affiliateDashboardSchema = z.strictObject({
  followerCount: count,
  isCreator: z.boolean(),
  clicks: count,
  orders: count,
  /** Mọi thời điểm, khớp với Ví. */
  commission: walletPart,
  items: z
    .array(
      z.strictObject({
        item: marketItemCardSchema,
        /** Có thì đang nằm trong Trưng bày; dùng để bỏ món. */
        showcaseId: id.nullable(),
        clicks: count,
        orders: count,
        earned: z.number().int().nonnegative(),
        /** Shop đã hạ hoa hồng: nội dung của tôi có trước `cutAt` còn hưởng `percent` tới `until`. */
        kept: z
          .strictObject({
            percent: z.number().int().positive(),
            cutAt: z.iso.datetime(),
            until: z.iso.datetime(),
          })
          .nullable(),
      }),
    )
    .max(50),
});
export type AffiliateDashboard = z.infer<typeof affiliateDashboardSchema>;

/**
 * `GET /orders/affiliate/promoters?kind=&id=`: những người đang giới thiệu một món của tôi.
 * Chỉ chủ món xem được. Lượt bấm và đơn tính trong 30 ngày, `paid` là phần hoa hồng đã về ví họ;
 * đơn còn trong hạn báo lỗi thì chưa tính.
 */
export const itemPromoterSchema = z.strictObject({
  person: publicPersonSchema,
  /** Bài mới nhất có gắn món; null khi bài đã gỡ nhưng vẫn còn lượt bấm hoặc đơn. */
  post: z.strictObject({ id, excerpt: z.string(), isVideo: z.boolean() }).nullable(),
  postCount: count,
  clicks: count,
  orders: count,
  paid: z.number().int().nonnegative(),
});
export type ItemPromoter = z.infer<typeof itemPromoterSchema>;
export const itemPromoterListSchema = z.array(itemPromoterSchema).max(20);
