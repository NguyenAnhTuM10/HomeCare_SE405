/**
 * Domain enums shared by every client. Values mirror the Prisma enums in
 * backend/prisma/schema.prisma — change both together.
 */

export const UserRole = {
  CUSTOMER: 'CUSTOMER',
  TECHNICIAN: 'TECHNICIAN',
  ADMIN: 'ADMIN',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const UserStatus = {
  ACTIVE: 'ACTIVE',
  LOCKED: 'LOCKED',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

// Trạng thái booking theo docs/specs/luong-nghiep-vu.md mục 4. Phải khớp enum BookingStatus trong backend/prisma/schema/booking.prisma.
// Bản cũ (PENDING_PAYMENT, CONFIRMED_CASH, PAID, EXPIRED) đã bỏ vì khách trả khi xong việc (ADR-0009).
/** Dispatch -> assigned -> en route -> arrived -> work -> payment -> completed. */
export const BookingStatus = {
  PENDING_DISPATCH: 'PENDING_DISPATCH',
  ASSIGNED: 'ASSIGNED',
  EN_ROUTE: 'EN_ROUTE',
  ARRIVED: 'ARRIVED',
  IN_PROGRESS: 'IN_PROGRESS',
  WORK_DONE: 'WORK_DONE',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;
export type BookingStatus = (typeof BookingStatus)[keyof typeof BookingStatus];

export const PaymentStatus = {
  PENDING: 'PENDING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
  REFUNDED: 'REFUNDED',
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const PaymentMethod = {
  GATEWAY: 'GATEWAY',
  CASH: 'CASH',
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

export const ServiceDomain = {
  CLEANING: 'CLEANING',
  REPAIR: 'REPAIR',
  APPLIANCE: 'APPLIANCE',
  // Spec resale §6.1: nhóm riêng để chỉ đặt kiểm định qua luồng đồ cũ.
  INSPECTION: 'INSPECTION',
} as const;
export type ServiceDomain = (typeof ServiceDomain)[keyof typeof ServiceDomain];

// Trạng thái thanh toán của chính booking (tách khỏi PaymentStatus của từng giao dịch): UNPAID khi đặt, PAID khi COMPLETED.
export const BookingPaymentStatus = {
  UNPAID: 'UNPAID',
  PAID: 'PAID',
} as const;
export type BookingPaymentStatus = (typeof BookingPaymentStatus)[keyof typeof BookingPaymentStatus];

// Mã lý do hủy bắt buộc khi sang CANCELLED (mục 4 và 5.7): dùng để tính phí hủy và thống kê. CUSTOMER_NO_SHOW là mã duy nhất KTV được dùng khi hủy ở ARRIVED.
export const CancelReasonCode = {
  CUSTOMER_CHANGED_MIND: 'CUSTOMER_CHANGED_MIND',
  NO_TECHNICIAN: 'NO_TECHNICIAN',
  CUSTOMER_NO_SHOW: 'CUSTOMER_NO_SHOW',
  TECHNICIAN_UNAVAILABLE: 'TECHNICIAN_UNAVAILABLE',
  ADMIN_ACTION: 'ADMIN_ACTION',
  OTHER: 'OTHER',
} as const;
export type CancelReasonCode = (typeof CancelReasonCode)[keyof typeof CancelReasonCode];
