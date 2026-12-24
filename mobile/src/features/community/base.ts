/**
 * Khách và KTV dùng chung màn Cộng đồng nhưng nằm ở hai nhánh route khác nhau (mỗi vai trò bị chặn khỏi
 * nhánh của vai trò kia), nên mọi màn nhận `base` và dựng đường dẫn từ đó.
 */
import { useSegments, type Href } from 'expo-router';

export type CommunityBase = '/customer/community' | '/technician/community';

/** Nhánh đang đứng, cho các màn dùng chung không nhận `base` qua props. */
export function useCommunityBase(): CommunityBase {
  const segments: string[] = useSegments();
  return segments.includes('technician') ? '/technician/community' : '/customer/community';
}

/** Đường dẫn màn con của Cộng đồng (route khai ở cả hai nhánh). */
export const communityHref = (base: CommunityBase, path: string) => `${base}/${path}` as Href;
