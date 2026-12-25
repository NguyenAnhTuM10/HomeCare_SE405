// Sản phẩm của shop: ảnh, giá, tồn, hoa hồng, trạng thái; bấm vào để sửa.
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  ScreenHeader,
  Tag,
  useGoBack,
} from '@/ui';
import { priceText } from '../market/market-logic';
import { useLoad } from '@/lib/query';
import { LineRow } from '../orders/order-lines';
import { listMyProducts } from './shop-api';

const statusLabels = { DRAFT: 'Bản nháp', ACTIVE: 'Đang bán', HIDDEN: 'Đã ẩn' };

export default function ProductsScreen() {
  const back = useGoBack('/customer/market/selling');
  const products = useLoad('my-products', listMyProducts);
  return (
    <Screen
      header={<ScreenHeader title="Đồ mới trong gian hàng" onBack={back} />}
      footer={
        <Button
          label="Thêm sản phẩm"
          onPress={() => router.push('/customer/market/selling/product')}
        />
      }
    >
      {!products.data ? (
        products.error ? (
          <ErrorState error={products.error} onRetry={products.reload} />
        ) : (
          <LoadingState label="Đang tải sản phẩm" />
        )
      ) : !products.data.length ? (
        <EmptyState title="Chưa có sản phẩm nào" line="Đăng món đầu tiên để mở hàng nhé." />
      ) : (
        products.data.map((p) => {
          const prices = p.variants.map((v) => v.price);
          const stock = p.variants.reduce((n, v) => n + v.available, 0);
          return (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityLabel={`${p.title}, ${statusLabels[p.status]}, còn ${stock}`}
              onPress={() =>
                router.push({
                  pathname: '/customer/market/selling/product',
                  params: { id: p.id },
                })
              }
            >
              <Card>
                <LineRow
                  photoPath={p.photoPaths[0] ?? null}
                  title={p.title}
                  detail={`${stock ? `Còn ${stock}` : 'Hết hàng'} · Hoa hồng ${p.commissionPercent}%`}
                  price={priceText(Math.min(...prices), Math.max(...prices))}
                />
                <View style={{ flexDirection: 'row' }}>
                  <Tag
                    label={statusLabels[p.status]}
                    tone={p.status === 'ACTIVE' ? 'success' : 'neutral'}
                  />
                </View>
              </Card>
            </Pressable>
          );
        })
      )}
    </Screen>
  );
}
