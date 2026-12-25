/**
 * Mở một món từ bài viết, video hoặc Trưng bày: ghi lượt bấm giới thiệu trước rồi mới sang trang món
 * (spec market mục 5). Lỗi khi ghi không được chặn người xem, chỉ chờ tối đa 1,5 giây.
 */
import type { ItemRef, RecordReferralInput } from '@homecare/shared';
import { router } from 'expo-router';
import { recordClick } from './social-api';

let opening = false;

export async function openItem(item: ItemRef, source?: RecordReferralInput['source']) {
  if (opening) return;
  opening = true;
  try {
    if (source) {
      const wait = new Promise<void>((done) => setTimeout(done, 1500));
      await Promise.race([recordClick({ item, source }).catch(() => undefined), wait]);
    }
    // Route của phần Chợ (M5).
    router.push(`/customer/market/item/${item.kind}/${item.id}` as never);
  } finally {
    opening = false;
  }
}
