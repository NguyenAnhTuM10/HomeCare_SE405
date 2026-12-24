/** Chi tiết một bài Cộng đồng. */
import { useLocalSearchParams } from 'expo-router';
import { CommunityPostScreen } from '@/features/community/post-screen';

export default function PostRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <CommunityPostScreen key={id} base="/technician/community" id={id} />;
}
