import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';

/** HC-92 · Gửi vị trí GPS chạy nền, tự chỉnh tần suất theo tốc độ và pin. */
export default function TechnicianLocationScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Định vị"
      title="Vị trí hiện tại"
      description="Cập nhật GPS để khách theo dõi hành trình và ETA của bạn."
      ticket="HC-92"
    />
  );
}
