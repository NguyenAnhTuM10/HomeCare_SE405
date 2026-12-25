// Một đường dẫn cho mọi món (ItemRef): đồ mới và đồ cũ mở đúng trang chi tiết của nó.
import { itemRefSchema } from '@homecare/shared';
import { useLocalSearchParams } from 'expo-router';

import { Button, EmptyState, Screen } from '@/ui';
import ProductScreen from './product-screen';
import UsedScreen from './used-screen';
import { openTab } from '@/lib/navigation';

export default function ItemRoute() {
  const params = useLocalSearchParams<{ kind: string; id: string }>();
  const ref = itemRefSchema.safeParse({ kind: params.kind, id: params.id });
  if (!ref.success)
    return (
      <Screen>
        <EmptyState mood="think" title="Không tìm thấy món này">
          <Button label="Về chợ" onPress={() => openTab('/customer/market')} />
        </EmptyState>
      </Screen>
    );
  const { kind, id } = ref.data;
  return kind === 'PRODUCT' ? <ProductScreen key={id} id={id} /> : <UsedScreen key={id} id={id} />;
}
