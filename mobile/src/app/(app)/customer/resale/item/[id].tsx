/**
 * Chi tiết tin cho người mua (spec mục 4.2). Tin của người bán vẫn ở route `[id]` để hai vai không lẫn nhau.
 */
import { useLocalSearchParams } from 'expo-router';
import { MarketDetail } from '@/features/resale/market/market-detail';

export default function ResaleItemRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MarketDetail key={id} id={id} />;
}
