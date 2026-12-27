const HOUR_MS = 3_600_000;

/**
 * Hạn chót tìm thợ. Bình thường là trước giờ hẹn 1 giờ, để thợ kịp tới. Khi trình bày (DEMO_TOOLS) khách đặt cho ngay
 * bây giờ, nên hạn lùi thành sau giờ hẹn 1 giờ; nếu giữ hạn cũ thì lịch vừa đặt đã quá hạn và bị hủy ngay.
 */
export function cutoffAt(start: Date, demo = false) {
  return start.getTime() + (demo ? HOUR_MS : -HOUR_MS);
}

export function expiresAt(start: Date, emergency: boolean, now: number, demo = false) {
  return new Date(Math.min(cutoffAt(start, demo), now + (emergency ? 90_000 : 600_000)));
}
