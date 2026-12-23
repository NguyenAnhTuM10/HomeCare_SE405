/**
 * Đồng hồ 15 phút chờ duyệt báo giá sửa trong lượt kiểm định, dùng chung cho app khách và KTV (spec mục 6.2).
 * Server gửi số giây còn lại; app chỉ đo quãng đã trôi từ lúc nhận nên giờ máy lệch cũng không sai.
 */
import { useEffect, useState } from 'react';

export function secondsLeft(expiresInSec: number, elapsedMs: number): number {
  return Math.max(0, Math.ceil(expiresInSec - elapsedMs / 1000));
}

// "14:59"; phút không thêm số 0 ở đầu.
export function clockLabel(seconds: number): string {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

// null khi báo giá không có hạn. Mỗi lần server trả số mới thì đếm lại từ số đó.
export function useQuoteCountdown(expiresInSec: number | undefined): number | null {
  const [left, setLeft] = useState(expiresInSec ?? null);
  useEffect(() => {
    if (expiresInSec === undefined) return setLeft(null);
    const startedAt = performance.now();
    const tick = () => setLeft(secondsLeft(expiresInSec, performance.now() - startedAt));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [expiresInSec]);
  return left;
}
