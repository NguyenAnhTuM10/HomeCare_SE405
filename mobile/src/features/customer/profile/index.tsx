import { HotlineCard } from '@/components/HotlineCard';
import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';
import { SignOutCard } from '@/components/SignOutCard';
import { NotificationPreferencesCard } from '@/features/notifications/preferences-card';
import { ChangePasswordCard } from '@/features/auth/change-password';

/** HC-32 · Hồ sơ khách hàng, địa chỉ, thiết bị. */
export default function CustomerProfileScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Profile domain"
      title="Hồ sơ người dùng"
      description="Quản lý thông tin cá nhân, địa chỉ, bảo mật và ưu tiên phục vụ."
      ticket="HC-32"
    >
      <NotificationPreferencesCard />
      <ChangePasswordCard />
      <HotlineCard />
      <SignOutCard />
    </ScreenPlaceholder>
  );
}
