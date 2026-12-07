/**
 * Hợp đồng thanh toán HC-36/HC-105 cho app, API và worker.
 * Khai báo DTO và payload Outbox với số tiền nguyên VND theo PAY-7.
 */
import { z } from 'zod';
import type { PaymentStatus } from './enums';

// PAY-7: khách chỉ chọn lịch đặt. Schema strict chặn số tiền và trạng thái do client gửi.
export const createPaymentSchema = z.object({ bookingId: z.uuid() }).strict();

// PAY-6: KTV và khách chỉ gửi mã lịch, khách gửi thêm câu trả lời. Server lấy tổng tiền đã chốt.
export const collectCashPaymentSchema = createPaymentSchema;
export const confirmCashPaymentSchema = collectCashPaymentSchema.extend({ paid: z.boolean() });

export interface CreatePaymentResponse {
  paymentId: string;
  status: PaymentStatus;
  amount: number;
  expiresAt: string;
  paymentUrl: string;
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

// ADR-0009 mục 2: số tiền là T nguyên VND; tiền mặt vẫn ghi nhận T = 0 nếu lịch đã chốt giá đó.
const cashPaymentAmount = z.number().int().nonnegative();

// Thông báo và job dùng cùng hạn tuyệt đối, tính từ lúc KTV báo đã thu.
export const paymentCashCollectedSchema = z
  .object({
    ...paymentEventIds,
    customerId: z.uuid(),
    amount: cashPaymentAmount,
    autoConfirmAt: z.iso.datetime(),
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

// HC-63 nhận đủ hai bên và định danh giao dịch để mở khiếu nại một lần.
export const paymentCashDisputedSchema = z
  .object({ ...paymentEventIds, customerId: z.uuid(), technicianId: z.uuid() })
  .strict();
