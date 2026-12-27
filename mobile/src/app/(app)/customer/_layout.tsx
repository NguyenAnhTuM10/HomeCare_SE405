/**
 * Khu vực của khách: thanh tab nằm dưới cùng, mọi màn con (chi tiết, chat, ví, đơn, sổ địa chỉ…) xếp chồng lên trên.
 * Nhờ vậy mở màn con từ bất kỳ tab nào, bấm Quay lại luôn về đúng màn vừa rời. Đừng đặt màn con vào trong một tab:
 * mở nó từ tab khác sẽ thành nhảy tab, nút Quay lại đứng im hoặc về nhầm chỗ.
 * Màn con để xem thì vẽ thêm một thanh dưới giống hệt (danh sách ở `features/customer/tabs.ts`).
 */
import { Stack } from 'expo-router';
import { WithBrowseTabBar } from '@/features/customer/browse-tab-bar';

export const unstable_settings = { anchor: '(tabs)' };

export default function CustomerLayout() {
  return (
    <WithBrowseTabBar>
      <Stack screenOptions={{ headerShown: false }} />
    </WithBrowseTabBar>
  );
}
