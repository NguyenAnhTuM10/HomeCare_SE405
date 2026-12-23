/**
 * HC-130: hợp đồng tổng hợp tài chính dùng chung để API và trang quản trị đọc cùng số liệu.
 */
import { z } from 'zod';

// Giới hạn khoảng báo cáo để tránh truy vấn lịch sử không giới hạn.
const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

// Chỉ nhận mốc ISO và kiểm tra khoảng trước khi truy vấn.
export const financeSummaryQuerySchema = z
  // Cho phép độ lệch múi giờ để bên gọi gửi mốc theo giờ địa phương.
  .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .strict()
  .refine(
    ({ from, to }) => {
      const duration = Date.parse(to) - Date.parse(from);
      return duration > 0 && duration <= MAX_RANGE_MS;
    },
    { path: ['to'], message: 'Mốc kết thúc phải sau mốc bắt đầu và cách tối đa 366 ngày' },
  );

// Các khoản tiền dùng số nguyên VND có dấu để biểu diễn cả phần thu hồi và hoa hồng âm.
const money = z.number().int();
const count = z.number().int().nonnegative();
const countedTotal = z.object({ total: money, count }).strict();
const technicianTotal = z.object({ total: money, technicians: count }).strict();

// Kiểm tra chặt cả từng nhóm chỉ số để bên gọi phát hiện sai lệch hợp đồng.
export const financeSummarySchema = z
  .object({
    // Phản hồi giữ nguyên độ lệch múi giờ của hai mốc đã gửi.
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
    collected: z.object({ total: money, gateway: money, cash: money, count }).strict(),
    refunded: countedTotal,
    technicianShare: money,
    platformCommission: money,
    payoutsPending: technicianTotal,
    technicianDebt: technicianTotal,
    customerDebt: countedTotal,
    invalidCallbacks: count,
    // HC-128: đếm theo thời điểm ghi nhận sai lệch lần đầu.
    mismatched: count,
    generatedAt: z.iso.datetime(),
  })
  .strict();

// Suy kiểu từ schema để DTO và service cùng theo hợp đồng của trang quản trị.
export type FinanceSummaryQuery = z.output<typeof financeSummaryQuerySchema>;
export type FinanceSummary = z.output<typeof financeSummarySchema>;
