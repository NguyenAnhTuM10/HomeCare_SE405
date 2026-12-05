import { BackToLogin } from '@/components/BackToLogin';
import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';

/** HC-88 · Registration for customers. Kept here so its owner only edits this folder. */
export default function RegisterScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Tạo tài khoản khách hàng"
      title="Bắt đầu với HomeCare"
      description="Tạo tài khoản để đặt lịch, theo dõi thiết bị và quản lý thanh toán cho gia đình bạn."
      ticket="HC-88"
    >
      <BackToLogin />
    </ScreenPlaceholder>
  );
}
