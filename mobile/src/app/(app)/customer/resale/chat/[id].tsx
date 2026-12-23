/**
 * Khung chat của một cuộc trò chuyện đồ cũ; cũng là đích của thông báo trả giá (spec mục 6.8, 10).
 */
import { useLocalSearchParams } from 'expo-router';
import { ChatScreen } from '@/features/resale/chat/chat-screen';

export default function ResaleChatRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ChatScreen key={id} id={id} />;
}
