/**
 * Đếm số lần sở thích vừa đổi mạnh (thêm món vào giỏ). Bảng tin gắn số này vào khóa danh sách: bình thường quay lại thì
 * giữ nguyên chỗ đang đọc, còn vừa thêm giỏ thì xếp lại ngay để bài gắn món đó lên đầu.
 */
import { useSyncExternalStore } from 'react';

let version = 0;
const listeners = new Set<() => void>();

export function interestChanged() {
  version += 1;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useInterestVersion = () =>
  useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
