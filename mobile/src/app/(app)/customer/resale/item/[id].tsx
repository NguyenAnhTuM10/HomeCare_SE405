/** Đường dẫn chi tiết đồ cũ cũ (khung chat dùng): mở trang chi tiết của Chợ. */
import { useLocalSearchParams } from 'expo-router';

import UsedScreen from '@/features/market/used-screen';

export default function ResaleItemRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <UsedScreen key={id} id={id} />;
}
