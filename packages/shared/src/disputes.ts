/**
 * Hợp đồng Outbox HC-57/HC-63 giữa support và payments để giữ hoặc mở khóa thu nhập.
 * Payments theo dõi định danh khiếu nại, còn quyết định xử lý do support cung cấp.
 */
import { z } from 'zod';

// Hai sự kiện dùng cùng định danh để vẫn xử lý đúng khi Outbox gửi lại hoặc gửi lệch thứ tự.
export const disputeOpenedSchema = z
  .object({ bookingId: z.uuid(), disputeId: z.uuid(), occurredAt: z.iso.datetime() })
  .strict();

// HC-63 quyết định giá trị outcome; HC-57 dùng sự kiện kết thúc để gỡ giữ, HC-62 lo thu hồi.
export const disputeResolvedSchema = disputeOpenedSchema.extend({
  outcome: z.string().trim().min(1),
});
