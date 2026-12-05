import { BackToLogin } from '@/components/BackToLogin';
import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';

/** HC-89 · Password reset by email. */
export default function ForgotPasswordScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Khôi phục tài khoản"
      title="Quên mật khẩu"
      description="Nhập email đã đăng ký. Chúng tôi sẽ gửi hướng dẫn đặt lại mật khẩu cho bạn."
      ticket="HC-89"
    >
      <BackToLogin />
    </ScreenPlaceholder>
  );
}
