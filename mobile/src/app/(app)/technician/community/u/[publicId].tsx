/** Trang cá nhân công khai. */
import { useLocalSearchParams } from 'expo-router';
import { SocialProfileScreen } from '@/features/social/profile-screen';

export default function ProfileRoute() {
  const { publicId } = useLocalSearchParams<{ publicId: string }>();
  return <SocialProfileScreen key={publicId} publicId={publicId} />;
}
