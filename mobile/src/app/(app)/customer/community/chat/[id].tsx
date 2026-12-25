/** Chat với một người bạn hoặc một gian hàng; mở từ trang món thì kèm `kind` và `item` là món đang hỏi. */
import { itemRefSchema } from '@homecare/shared';
import { useLocalSearchParams } from 'expo-router';
import { DirectChatScreen } from '@/features/social/chat-screen';

export default function DirectChatRoute() {
  const { id, kind, item } = useLocalSearchParams<{ id: string; kind?: string; item?: string }>();
  const about = itemRefSchema.safeParse({ kind, id: item });
  return <DirectChatScreen key={id} id={id} about={about.data} />;
}
