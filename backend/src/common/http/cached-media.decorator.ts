/**
 * Dùng cho route trả ảnh có quyền xem (sản phẩm, tin đồ cũ, bài cộng đồng, ảnh đại diện).
 * - Cho máy của chính người xem nhớ ảnh một thời gian: mở lại màn không tải lại. `private` nên máy chủ trung gian không giữ;
 *   `Vary: Authorization` để đổi tài khoản trên cùng máy không thấy ảnh của tài khoản trước.
 * - Nới giới hạn lượt gọi: một màn Chợ đã cần vài chục ảnh, nhiều máy chung một wifi dùng chung hạn mức mặc định 120 lượt/phút.
 * Chỉ dùng khi mỗi đường dẫn luôn trả đúng một ảnh. Ảnh giấy tờ, khiếu nại, đơn hàng vẫn để `no-store`.
 */
import { applyDecorators, Header } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

export const MEDIA_LIMIT = { default: { limit: 1200, ttl: 60_000 } };

export const CachedMedia = (maxAgeSeconds = 3600) =>
  applyDecorators(
    Header('Cache-Control', `private, max-age=${maxAgeSeconds}`),
    Header('Vary', 'Authorization, Origin'),
    Throttle(MEDIA_LIMIT),
  );
