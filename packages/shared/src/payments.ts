/**
 * Hợp đồng thanh toán HC-36/HC-105 cho app, API và worker.
 * Khai báo DTO và payload Outbox với số tiền nguyên VND theo PAY-7.
 */
import { z } from 'zod';
import type { PaymentMethod, PaymentStatus } from './enums';

const bookingIdSchema = z.object({ bookingId: z.uuid() }).strict();

// PAY-7: khách chỉ chọn lịch đặt. Schema strict chặn số tiền và trạng thái do client gửi.
export const createPaymentSchema = bookingIdSchema.extend({
  returnTo: z.literal('MOBILE').optional(),
});

export const MOBILE_PAYMENT_RETURN_URL = 'homecare://customer/payment';
export const MOBILE_TOP_UP_RETURN_URL = 'homecare://technician/earnings';
export const MOBILE_ORDER_RETURN_URL = 'homecare://customer/market/orders';

export function mobileOrderReturnUrl(orderId: string): string {
  return `${MOBILE_ORDER_RETURN_URL}/${orderId}`;
}

export function mobilePaymentReturnUrl(bookingId: string): string {
  return `${MOBILE_PAYMENT_RETURN_URL}?bookingId=${bookingId}`;
}

export function mobileDebtPaymentReturnUrl(debtId: string): string {
  return `${MOBILE_PAYMENT_RETURN_URL}?debtId=${debtId}`;
}

export function isMobilePaymentReturnUrl(url: URL): boolean {
  if (url.href === MOBILE_TOP_UP_RETURN_URL) return true;
  if (url.href.startsWith(MOBILE_ORDER_RETURN_URL + '/'))
    return z.uuid().safeParse(url.href.slice(MOBILE_ORDER_RETURN_URL.length + 1)).success;
  const bookingId = url.searchParams.get('bookingId');
  const debtId = url.searchParams.get('debtId');
  return (
    (bookingId !== null &&
      bookingIdSchema.safeParse({ bookingId }).success &&
      url.href === mobilePaymentReturnUrl(bookingId)) ||
    (debtId !== null &&
      bookingIdSchema.safeParse({ bookingId: debtId }).success &&
      url.href === mobileDebtPaymentReturnUrl(debtId))
  );
}

// PAY-6: KTV chỉ gửi mã lịch để server lấy tổng tiền đã chốt.
export const collectCashPaymentSchema = bookingIdSchema;

export const reportUncollectedSchema = bookingIdSchema;
export const createDebtCheckoutSchema = z
  .object({ returnTo: z.literal('MOBILE').optional() })
  .strict();

export type CustomerDebtKind = 'UNPAID_SERVICE' | 'LATE_CANCELLATION';
export type CustomerDebtStatus = 'OPEN' | 'PAID';
// HC-106: payload sự kiện outbox của sổ nợ khách.
export const customerDebtCreatedSchema = z
  .object({
    debtId: z.uuid(),
    bookingId: z.uuid(),
    customerId: z.uuid(),
    kind: z.enum(['UNPAID_SERVICE', 'LATE_CANCELLATION']),
    amount: z.number().int().positive(),
  })
  .strict();
export const customerDebtPaidSchema = z
  .object({
    debtId: z.uuid(),
    bookingId: z.uuid(),
    paymentId: z.uuid(),
    paidAt: z.iso.datetime(),
  })
  .strict();

export interface CustomerDebtDetail {
  id: string;
  bookingId: string;
  kind: CustomerDebtKind;
  amount: number;
  status: CustomerDebtStatus;
  createdAt: string;
  paidAt: string | null;
}
export interface CustomerDebtListResponse {
  debts: CustomerDebtDetail[];
}
export interface ReportableUncollectedBooking {
  bookingId: string;
  code: string;
  total: number;
  workDoneAt: string;
}
export interface ReportableUncollectedResponse {
  bookings: ReportableUncollectedBooking[];
}

export interface CreatePaymentResponse {
  paymentId: string;
  status: PaymentStatus;
  amount: number;
  expiresAt: string;
  paymentUrl: string;
}

// HC-107: số nạp do server tính từ nợ khả dụng, client không được gửi amount.
export const createTopUpSchema = z.object({ returnTo: z.literal('MOBILE').optional() }).strict();

export type TopUpStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';

export interface CreateTopUpResponse {
  topUpId: string;
  status: TopUpStatus;
  amount: number;
  expiresAt: string;
  paymentUrl: string;
}

export interface TopUpDetail {
  topUpId: string;
  status: TopUpStatus;
  amount: number;
  paidAt: string | null;
  expiresAt: string;
}

export interface PaymentDetail {
  bookingId: string;
  status: PaymentStatus;
  amount: number;
  paidAt: string | null;
  expiresAt: string;
}

// HC-105: hai lệnh tiền mặt trả cùng hình dạng để app theo dõi PENDING và kết quả cuối.
export interface CashPaymentResponse extends PaymentDetail {
  paymentId: string;
}

export interface BookingPayment extends CashPaymentResponse {
  method: PaymentMethod;
}

export interface BookingPaymentResponse {
  payment: BookingPayment | null;
}

// HC-107: payload outbox của ba sự kiện nạp tiền. Parse trước khi ghi để lỗi dữ liệu lộ ra ngay
// trong transaction, thay vì nằm trong hàng đợi rồi làm consumer sau này thất bại.
const topUpEventFields = { topUpId: z.uuid(), technicianId: z.uuid() };
const topUpEventAmount = z.number().int().positive();
export const technicianTopUpCreatedEventSchema = z
  .object({ ...topUpEventFields, amount: topUpEventAmount, expiresAt: z.iso.datetime() })
  .strict();
export const technicianTopUpFailedEventSchema = z
  .object({ ...topUpEventFields, status: z.enum(['FAILED', 'CANCELLED']) })
  .strict();
export const technicianTopUpSucceededEventSchema = z
  .object({
    ...topUpEventFields,
    entryId: z.uuid(),
    amount: topUpEventAmount,
    paidAt: z.iso.datetime(),
  })
  .strict();

const paymentEventIds = {
  paymentId: z.uuid(),
  bookingId: z.uuid(),
};
const paymentEventFields = {
  ...paymentEventIds,
  amount: z.number().int().positive(),
};

// Worker lấy hạn tuyệt đối từ Outbox để chậm phát sự kiện cũng không kéo dài giao dịch.
export const paymentCreatedSchema = z
  .object({ ...paymentEventFields, expiresAt: z.iso.datetime() })
  .strict();

// ADR-0009: sự kiện ghi nhận giao dịch đã thu tiền và booking đã hoàn tất.
export const paymentSucceededSchema = z
  .object({ ...paymentEventFields, paidAt: z.iso.datetime() })
  .strict();
export type PaymentSucceeded = z.infer<typeof paymentSucceededSchema>;

// ADR-0009 mục 2: số tiền là T nguyên VND; tiền mặt vẫn ghi nhận T = 0 nếu lịch đã chốt giá đó.
const cashPaymentAmount = z.number().int().nonnegative();

// PAY-6: thông báo cho khách sau khi ghi nhận thu tiền mặt.
export const paymentCashCollectedSchema = z
  .object({
    ...paymentEventIds,
    customerId: z.uuid(),
    amount: cashPaymentAmount,
  })
  .strict();

// HC-77 dùng paymentId để chống ghi lặp và dùng amount cùng technicianId cho bút toán E − T.
export const paymentCashConfirmedSchema = z
  .object({
    ...paymentEventIds,
    technicianId: z.uuid(),
    amount: cashPaymentAmount,
    paidAt: z.iso.datetime(),
  })
  .strict();

// HC-106 phát sau khi thu phí hủy. amount là phí đã thu, technicianShare là phần đã chốt từ HC-71.
export const paymentCancellationFeeConfirmedSchema = z
  .object({
    ...paymentEventFields,
    technicianId: z.uuid(),
    technicianShare: z.number().int().positive().max(2_147_483_647),
    paidAt: z.iso.datetime(),
  })
  .strict();

/**
 * HC-105 (phía KTV): trạng thái thu tiền của một lịch, server tính sẵn để app không tự suy luận.
 * - NOT_READY: công việc chưa xong hoặc lịch đã hủy, chưa có gì để thu
 * - READY: chờ thanh toán, KTV được báo đã thu tiền mặt
 * - GATEWAY_PENDING: khách đang trả qua cổng (còn hạn 15 phút), khóa nút tiền mặt để không thu hai lần
 * - DEBT_REPORTED: đã báo chưa thu được, khoản này là nợ của khách (PAY-3)
 * - PAID: đã thanh toán xong
 */
export const TechnicianCollectionState = {
  NOT_READY: 'NOT_READY',
  READY: 'READY',
  GATEWAY_PENDING: 'GATEWAY_PENDING',
  DEBT_REPORTED: 'DEBT_REPORTED',
  PAID: 'PAID',
} as const;
export type TechnicianCollectionState =
  (typeof TechnicianCollectionState)[keyof typeof TechnicianCollectionState];

/** `GET /payments/bookings/:bookingId/collection`, chỉ KTV đang được gán đọc được (người khác: 404). */
export const technicianCollectionSchema = z
  .object({
    bookingId: z.uuid(),
    /** T khách phải trả (VND), lấy từ booking; không phải thu nhập của KTV. */
    total: z.number().int().nonnegative(),
    state: z.enum(TechnicianCollectionState),
    /** Phương thức của khoản đang xử lý hoặc đã trả; null khi chưa có khoản nào. */
    method: z.enum(['GATEWAY', 'CASH']).nullable(),
    /** Hạn của khoản đang chờ: cổng 15 phút. null ở các trạng thái khác. */
    expiresAt: z.iso.datetime().nullable(),
    paidAt: z.iso.datetime().nullable(),
  })
  .strict();
export type TechnicianCollection = z.infer<typeof technicianCollectionSchema>;

// HC-128: admin đối chiếu số tiền và mã giao dịch, không nhận payload hay chữ ký.
export const paymentMismatchQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const paymentMismatchSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['DOUBLE_PAYMENT', 'AMOUNT', 'REVIEW']),
    targetType: z.enum(['PAYMENT', 'TOP_UP', 'ORDER_PAYMENT']),
    targetId: z.uuid(),
    expectedAmount: z.number().int(),
    receivedAmount: z.number(),
    provider: z.string(),
    providerTransactionNo: z.string(),
    source: z.enum(['ipn', 'return', 'reconcile']),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type PaymentMismatchDetail = z.infer<typeof paymentMismatchSchema>;
