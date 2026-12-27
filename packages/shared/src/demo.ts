// Công cụ trình bày: lấy vị trí điện thoại đang đứng làm chỗ demo. Server chỉ mở khi DEMO_TOOLS=true.
import { z } from 'zod';

export const demoPlaceSchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  })
  .strict();
export type DemoPlaceInput = z.infer<typeof demoPlaceSchema>;

export interface DemoPlaceResult {
  /** Quận dùng để khớp khách với thợ. */
  district: string;
  /** Chỗ vừa lấy, viết để người trình bày đọc và kiểm lại. */
  place: string;
  /** Số đơn mẫu của khách được dời về đây; thợ thì luôn là 0. */
  movedBookings: number;
}
