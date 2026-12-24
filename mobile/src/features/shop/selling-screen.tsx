// "Tôi bán": lối vào tin đồ cũ của tôi, tin nhắn mua bán và cửa hàng của tôi.
import { router } from 'expo-router';
import { MessageCircle, Store, Tag } from 'lucide-react-native';

import { BigChoice, Screen, ScreenHeader, useGoBack } from '@/ui';

export default function SellingScreen() {
  const back = useGoBack('/customer/market');
  return (
    <Screen header={<ScreenHeader title="Tôi bán" onBack={back} />}>
      <BigChoice
        icon={Tag}
        title="Tin đồ cũ của tôi"
        line="Đăng món đang có ở nhà để bán lại"
        onPress={() => router.push('/customer/resale/mine')}
      />
      <BigChoice
        icon={MessageCircle}
        title="Tin nhắn mua bán"
        line="Trả lời người hỏi và lời trả giá"
        onPress={() =>
          router.push({ pathname: '/customer/community/inbox', params: { tab: 'TRADE' } })
        }
      />
      <BigChoice
        icon={Store}
        title="Cửa hàng của tôi"
        line="Bán đồ mới: mở shop, sản phẩm, đơn cần xử lý"
        onPress={() => router.push('/customer/market/selling/shop')}
      />
    </Screen>
  );
}
