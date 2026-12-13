import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';

/** HC-37 · Luồng đặt lịch (gộp Vệ sinh, Sửa chữa, Đặt lịch). */
export default function BookingScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Booking domain"
      title="Đặt dịch vụ"
      description="Tạo booking, chọn kỹ thuật viên, add-on và chuẩn bị chuyển sang thanh toán."
      ticket="HC-37"
    />
  );
}
