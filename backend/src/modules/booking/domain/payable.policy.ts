/** Lúc nào khách trả qua app được. */
import type { BookingStatus, ServiceDomain } from '@homecare/shared';

type Payable = {
  status: BookingStatus;
  paymentStatus: 'UNPAID' | 'PAID';
  total: number;
  serviceDomain: ServiceDomain;
};

/**
 * Giá đã chốt lúc đặt nên trả lúc nào cũng được, từ khi đặt tới khi thợ làm xong. Riêng lịch kiểm định còn có thể cộng
 * tiền sửa và phí đăng tin trong lúc làm, nên phải đợi xong mới biết đúng số tiền.
 */
export function isPayable({ status, paymentStatus, total, serviceDomain }: Payable): boolean {
  if (paymentStatus === 'PAID' || total <= 0) return false;
  if (status === 'CANCELLED' || status === 'COMPLETED') return false;
  return status === 'WORK_DONE' || serviceDomain !== 'INSPECTION';
}
