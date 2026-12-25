/** Chat với một người bạn. */
import { useLocalSearchParams } from 'expo-router';
import { DirectChatScreen } from '@/features/social/chat-screen';

export default function DirectChatRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DirectChatScreen key={id} id={id} />;
}
