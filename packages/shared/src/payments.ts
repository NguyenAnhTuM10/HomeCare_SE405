/**
 * Hợp đồng thanh toán HC-36 cho app, API và worker.
 * Khai báo DTO và payload Outbox với số tiền nguyên VND theo PAY-7.
 */
import { z } from 'zod';
import type { PaymentStatus } from './enums';

// PAY-7: khách chỉ chọn lịch đặt. Schema strict chặn số tiền và trạng thái do client gửi.
export const createPaymentSchema = z.object({ bookingId: z.uuid() }).strict();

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

const paymentEventFields = {
  paymentId: z.uuid(),
  bookingId: z.uuid(),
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
