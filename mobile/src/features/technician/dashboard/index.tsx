import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';

/** HC-90 · Tab Tổng quan của thợ, kèm nút bật/tắt nhận việc. */
export default function TechnicianDashboardScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Ca làm việc hôm nay"
      title="Tổng quan công việc"
      description="Theo dõi công việc, vị trí và báo cáo hoàn thành dành riêng cho kỹ thuật viên."
      ticket="HC-90"
    />
  );
}
