// Chi tiết đồ mới: ảnh lướt, giá theo phân loại, chọn phân loại và số lượng trong sheet, shop, "Bản cũ từ".
import { compactCount, ratingText } from '@/features/social/social-logic';
import { HOME_CATEGORY_LABELS, type ShopProduct } from '@homecare/shared';
import { router } from 'expo-router';
import { Minus, Plus, Star, Store } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { ApiError } from '@/lib/api-client';
import {
  BigChoice,
  Button,
  Card,
  ChoiceRow,
  ErrorState,
  Icon,
  IconButton,
  LoadingState,
  Mascot,
  Row,
  Screen,
  ScreenHeader,
  Sheet,
  sound,
  T,
  Tag,
  useGoBack,
} from '@/ui';
import { useIsCreator } from '@/features/social/use-creator';
import { useShopChat } from '@/features/social/use-shop-chat';
import { addToCart } from '../orders/orders-api';
import { useAction } from '../orders/use-action';
import { CartButton, Gallery, GoneItem, Similar } from './detail-parts';
import { getAlternatives, getShopProduct } from './market-api';
import { commissionAmount, composeHref, itemHref, priceText, vnd } from './market-logic';
import { useLoad } from '@/lib/query';

export default function ProductScreen({ id }: { id: string }) {
  const back = useGoBack('/customer/market');
  const product = useLoad(`product:${id}`, () => getShopProduct(id));
  if (product.error instanceof ApiError && product.error.status === 404)
    return <GoneItem itemRef={{ kind: 'PRODUCT', id }} onBack={back} />;
  if (!product.data)
    return (
      <Screen header={<ScreenHeader title="Chi tiết" onBack={back} />}>
        {product.error ? (
          <ErrorState error={product.error} onRetry={product.reload} />
        ) : (
          <LoadingState label="Đang tải sản phẩm" />
        )}
      </Screen>
    );
  return <Detail product={product.data} back={back} />;
}

function Detail({ product, back }: { product: ShopProduct; back: () => void }) {
  const ref = { kind: 'PRODUCT' as const, id: product.id };
  const alternatives = useLoad(`alternatives:PRODUCT:${product.id}`, () =>
    getAlternatives({ kind: 'PRODUCT', id: product.id }),
  );
  const creator = useIsCreator();
  const [open, setOpen] = useState(false);
  const [variantId, setVariantId] = useState<string>();
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(0);
  const action = useAction();
  const chat = useShopChat();

  const inStock = product.variants.filter((v) => v.available > 0);
  const variant = product.variants.find((v) => v.id === variantId) ?? inStock[0];
  const prices = product.variants.map((v) => v.price);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const left = variant?.available ?? 0;
  const count = Math.min(qty, Math.max(left, 1));
  const soldOut = !inStock.length;

  const add = () =>
    action.run(async () => {
      if (!variant) return;
      await addToCart({
        ref,
        variantId: variant.id,
        qty: count,
        price: variant.price,
        version: variant.version,
      });
      sound('add');
      setAdded((n) => n + 1);
      setOpen(false);
    });

  const buyUsed = alternatives.data?.buyUsed;
  return (
    <Screen
      header={<ScreenHeader title="Chi tiết" onBack={back} right={<CartButton />} />}
      footer={
        product.isMine ? (
          <Button
            label="Sửa món này"
            onPress={() =>
              router.push({
                pathname: '/customer/market/selling/product',
                params: { id: product.id },
              })
            }
          />
        ) : (
          <Row>
            <View style={{ flex: 1 }}>
              <Button
                label="Nhắn shop"
                variant="secondary"
                loading={chat.busy}
                onPress={() => void chat.open(product.shop.id, ref)}
              />
            </View>
            <View style={{ flex: 1.35 }}>
              <Button
                label={soldOut ? 'Hết hàng' : 'Thêm vào giỏ'}
                disabled={soldOut}
                onPress={() => {
                  action.clear();
                  setOpen(true);
                }}
              />
            </View>
          </Row>
        )
      }
    >
      {/* Chủ shop hay tới đây từ video của người khác: phải nói rõ vì sao thấy nút sửa thay vì nút mua. */}
      {product.isMine ? (
        <Card tone="primarySoft">
          <T kind="bodyBold" color="questionText">
            Đây là món của gian hàng bạn
          </T>
          <T kind="small" color="questionText">
            {product.commissionPercent > 0
              ? `Người khác được giới thiệu món này. Bán được qua bài của họ, bạn trả họ ${product.commissionPercent}% hoa hồng.`
              : 'Người mua thấy trang này cùng nút Thêm vào giỏ.'}
          </T>
        </Card>
      ) : null}
      <Gallery paths={product.photoPaths} title={product.title} />
      <View style={{ gap: 4 }}>
        <T kind="title">{priceText(low, high)}</T>
        <T kind="heading">{product.title}</T>
        <Row style={{ flexWrap: 'wrap' }}>
          <Tag label="Đồ mới" tone="neutral" />
          <T kind="small" color="textSecondary">
            {HOME_CATEGORY_LABELS[product.category]} · {product.brand}
            {product.model ? ` ${product.model}` : ''} · Đã bán {compactCount(product.soldCount)}
          </T>
        </Row>
        <Row>
          <Icon icon={Star} size="sm" color="primary" fill="marker" />
          <T kind="small" color="textSecondary">
            {product.rating
              ? `${ratingText(product.rating)} từ ${compactCount(product.ratingCount)} đánh giá`
              : 'Chưa có đánh giá'}
          </T>
        </Row>
      </View>
      {added ? (
        <Card tone="successSoft">
          <T kind="bodyBold" color="success">
            Đã thêm vào giỏ
          </T>
          <Button
            label="Mở giỏ hàng"
            variant="ghost"
            onPress={() => router.push('/customer/market/cart')}
          />
        </Card>
      ) : null}
      <BigChoice
        icon={Store}
        title={product.shop.name}
        line={`${product.shop.district} · Đã bán ${compactCount(product.shop.soldCount)}`}
        onPress={() =>
          router.push({ pathname: '/customer/market/shop/[id]', params: { id: product.shop.id } })
        }
      />
      {chat.error ? <T color="warning">{chat.error}</T> : null}
      {buyUsed ? (
        <Card tone="primarySoft">
          <T kind="bodyBold">Bản cũ từ {priceText(buyUsed.price, buyUsed.priceMax)}</T>
          <Button
            label="Xem đồ cũ cùng mẫu"
            variant="ghost"
            onPress={() => router.push(itemHref(buyUsed.ref))}
          />
        </Card>
      ) : null}
      {creator && !product.isMine && product.commissionPercent > 0 ? (
        <Card>
          <Row>
            <Mascot mood="happy" size={46} />
            <View style={{ flex: 1 }}>
              <T kind="bodyBold">Giới thiệu nhận {product.commissionPercent}%</T>
              <T kind="small" color="textSecondary">
                Có người mua qua bài của bạn thì bạn nhận khoảng{' '}
                {vnd(commissionAmount(low, product.commissionPercent))}.
              </T>
            </View>
          </Row>
          <Button
            label="Giới thiệu món này"
            variant="ghost"
            onPress={() => router.push(composeHref(ref))}
          />
        </Card>
      ) : null}
      <Card>
        <T kind="bodyBold">Mô tả</T>
        <T>{product.description}</T>
      </Card>
      <Similar title="Món cùng loại" cards={alternatives.data?.similar ?? []} />

      <Sheet open={open} title="Chọn phân loại" onClose={() => setOpen(false)}>
        {product.variants.map((v) => (
          <ChoiceRow
            key={v.id}
            title={`${v.label} · ${vnd(v.price)}`}
            hint={v.available ? `Còn ${v.available}` : 'Hết hàng'}
            selected={variant?.id === v.id}
            onPress={() => v.available && setVariantId(v.id)}
          />
        ))}
        <Row>
          <T kind="bodyBold" style={{ flex: 1 }}>
            Số lượng
          </T>
          <IconButton icon={Minus} label="Bớt một" onPress={() => setQty(Math.max(1, count - 1))} />
          <T kind="heading">{count}</T>
          <IconButton
            icon={Plus}
            label="Thêm một"
            onPress={() => setQty(Math.min(left, count + 1))}
          />
        </Row>
        {action.error ? (
          <T kind="small" color="warning">
            {action.error}
          </T>
        ) : null}
        <Button
          label={variant ? `Thêm vào giỏ · ${vnd(variant.price * count)}` : 'Hết hàng'}
          disabled={!variant || !left}
          loading={action.busy}
          onPress={() => void add()}
        />
      </Sheet>
    </Screen>
  );
}
