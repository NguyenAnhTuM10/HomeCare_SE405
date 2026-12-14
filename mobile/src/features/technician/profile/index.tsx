import { HotlineCard } from '@/components/HotlineCard';
import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';
import { SignOutCard } from '@/components/SignOutCard';

/** HC-90 · Hồ sơ kỹ thuật viên. */
export default function TechnicianProfileScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Hồ sơ"
      title="Hồ sơ kỹ thuật viên"
      description="Mã kỹ thuật viên, khu vực, kinh nghiệm và đánh giá của khách hàng."
      ticket="HC-90"
    >
      <HotlineCard />
      <SignOutCard />
    </ScreenPlaceholder>
  );
}
