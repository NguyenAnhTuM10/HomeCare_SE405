// Gian hàng công khai: ảnh bìa, logo, điểm, đã bán, theo dõi chủ shop, lưới sản phẩm.
import { compactCount, ratingText } from '@/features/social/social-logic';
import {
  followResultSchema,
  socialProfileSchema,
  type Shop,
  type ShopProduct,
} from '@homecare/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { MessageCircle } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { api, ApiError } from '@/lib/api-client';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Row,
  Screen,
  ScreenHeader,
  sound,
  T,
  useGoBack,
} from '@/ui';
import { useShopChat } from '@/features/social/use-shop-chat';
import { useAction } from '../orders/use-action';
import { ItemPhoto, ItemTile } from '../market/item-tile';
import { getShop, listShopProducts } from '../market/market-api';
import { useLoad } from '@/lib/query';
import { openTab } from '@/lib/navigation';

/** Thẻ món dựng từ sản phẩm của shop để dùng chung ô lưới của chợ. */
function productCard(p: ShopProduct) {
  const prices = p.variants.map((v) => v.price);
  const available = p.variants.some((v) => v.available > 0);
  return {
    ref: { kind: 'PRODUCT' as const, id: p.id },
    availability: available ? ('AVAILABLE' as const) : ('SOLD' as const),
    title: p.title,
    category: p.category,
    price: prices.length ? Math.min(...prices) : null,
    priceMax: prices.length ? Math.max(...prices) : null,
    photoPath: p.photoPaths[0] ?? null,
    badge: 'NEW' as const,
    seller: null,
    district: p.shop.district,
    commissionPercent: p.commissionPercent,
    soldCount: p.soldCount,
    isMine: p.isMine,
  };
}

export default function ShopScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const back = useGoBack('/customer/market');
  const state = useLoad(`shop:${id}`, async () => {
    const [shop, products] = await Promise.all([getShop(id), listShopProducts(id)]);
    return { shop, products };
  });
  const header = <ScreenHeader title="Gian hàng" onBack={back} />;
  if (!state.data)
    return (
      <Screen header={header}>
        {state.error instanceof ApiError && state.error.status === 404 ? (
          <EmptyState mood="think" title="Gian hàng này không còn mở">
            <Button label="Về chợ" onPress={() => openTab('/customer/market')} />
          </EmptyState>
        ) : state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <LoadingState label="Đang tải gian hàng" />
        )}
      </Screen>
    );
  const { shop, products } = state.data;
  return (
    <Screen header={header}>
      <Intro shop={shop} />
      {!products.length ? (
        <EmptyState
          title="Shop chưa đăng món nào"
          line="Bạn theo dõi để khi có hàng thì xem nhé."
        />
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {products.map((p) => (
            <View key={p.id} style={{ width: '47%', flexGrow: 1 }}>
              <ItemTile card={productCard(p)} />
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}

function Intro({ shop }: { shop: Shop }) {
  const path = '/social/profiles/' + encodeURIComponent(shop.ownerPublicId);
  const profile = useLoad(`profile-path:${path}`, async () =>
    socialProfileSchema.parse(await api(path)),
  );
  const action = useAction();
  const chat = useShopChat();
  const [changed, setChanged] = useState<string>();
  const relation = changed ?? profile.data?.relation;
  const following = relation === 'FOLLOWING' || relation === 'FRIENDS';

  const toggle = () =>
    action.run(async () => {
      const result = followResultSchema.parse(
        await api('/social/follows/' + encodeURIComponent(shop.ownerPublicId), {
          method: following ? 'DELETE' : 'PUT',
        }),
      );
      if (!following) sound('follow');
      setChanged(result.relation);
    });

  return (
    <Card>
      {shop.coverPath ? (
        <ItemPhoto path={shop.coverPath} label="Ảnh bìa gian hàng" style={{ height: 140 }} />
      ) : null}
      <Row>
        <ItemPhoto path={shop.logoPath} label="Logo" style={{ width: 64, height: 64 }} />
        <View style={{ flex: 1 }}>
          <T kind="heading">{shop.name}</T>
          <T kind="small" color="textSecondary">
            {shop.district}
          </T>
        </View>
      </Row>
      <T kind="bodyBold">
        {shop.rating
          ? `${ratingText(shop.rating)} điểm (${compactCount(shop.ratingCount)})`
          : 'Chưa có đánh giá'}
        {' · '}Đã bán {compactCount(shop.soldCount)} · {shop.productCount} sản phẩm
      </T>
      {shop.description ? <T color="textSecondary">{shop.description}</T> : null}
      {shop.isMine ? (
        <T kind="small" color="textSecondary">
          Đây là gian hàng của bạn, người mua đang thấy như thế này.
        </T>
      ) : null}
      {shop.isMine ? (
        <Button
          label="Sửa gian hàng"
          onPress={() =>
            router.push({ pathname: '/customer/market/selling', params: { edit: '1' } })
          }
        />
      ) : relation && relation !== 'SELF' ? (
        <Button
          label={following ? 'Đã theo dõi' : 'Theo dõi'}
          variant={following ? 'secondary' : 'primary'}
          loading={action.busy}
          onPress={() => void toggle()}
        />
      ) : null}
      {!shop.isMine ? (
        <Button
          label="Nhắn tin"
          icon={MessageCircle}
          variant="secondary"
          loading={chat.busy}
          onPress={() => void chat.open(shop.id)}
        />
      ) : null}
      {action.error || chat.error ? <T color="warning">{action.error || chat.error}</T> : null}
    </Card>
  );
}
