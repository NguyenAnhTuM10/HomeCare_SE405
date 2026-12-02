import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';

/** HC-98 · Trang chủ khách. Owner replaces this placeholder inside this folder. */
export default function CustomerHomeScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="HomeCare command center"
      title="Tổng quan chăm sóc nhà"
      description="Theo dõi thiết bị, lịch dịch vụ, kỹ thuật viên và thanh toán trong một màn hình."
      ticket="HC-98"
    />
  );
}
