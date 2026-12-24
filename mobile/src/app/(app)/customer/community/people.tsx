/** Người theo dõi hoặc đang theo dõi. */
import { useLocalSearchParams } from 'expo-router';
import { PeopleScreen } from '@/features/social/people-screen';

export default function PeopleRoute() {
  const { publicId, kind } = useLocalSearchParams<{ publicId: string; kind: string }>();
  return (
    <PeopleScreen publicId={publicId} kind={kind === 'following' ? 'following' : 'followers'} />
  );
}
