/**
 * Server có đang bật công cụ trình bày (DEMO_TOOLS) không. Bản thật trả 404 nên luôn là false.
 * Thẻ "Trình bày tại đây" và ô đặt "Ngay bây giờ" cùng hỏi chỗ này, chung một lần tải.
 */
import { api } from '@/lib/api-client';
import { useLoad } from '@/lib/query';

export function useDemoEnabled(): boolean {
  const { data } = useLoad('demo-place', () => api<{ enabled: boolean }>('/demo/place'), {
    freshMs: 600_000,
  });
  return !!data?.enabled;
}
