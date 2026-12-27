/**
 * Trang Bán hàng: mọi thứ của người bán ở một chỗ, theo thứ tự hay cần. Gian hàng của tôi, việc đang chờ,
 * hàng đang bán (đồ mới và đồ cũ), rồi tới tiền. Chưa có gian hàng vẫn bán đồ cũ được.
 */
import { compactCount, money, ratingText } from '@/features/social/social-logic';
import { getWallet } from '@/features/social/social-api';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ClipboardCheck,
  Eye,
  MessageCircle,
  Package,
  Pencil,
  ShoppingBag,
  Tag,
  Wallet,
} from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import {
  BigChoice,
  Button,
  Card,
  ErrorState,
  LinkRow,
  LoadingState,
  Row,
  Screen,
  ScreenHeader,
  Sheet,
  T,
  Tag as Label,
  useGoBack,
} from '@/ui';
import { useLoad } from '@/lib/query';
import { ItemPhoto } from '../market/item-tile';
import { inspectionEntry } from '../resale/listing-state';
import { ShopEditSheet } from './shop-edit-sheet';
import { useSeller } from './use-seller';

type Seller = ReturnType<typeof useSeller>;

export default function SellingScreen() {
  const back = useGoBack('/customer/market');
  // `?edit=1`: bấm "Sửa gian hàng" từ trang người mua thấy.
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const seller = useSeller();
  const wallet = useLoad('wallet', getWallet);
  const [editing, setEditing] = useState(!!edit);
  const [posting, setPosting] = useState(false);
  const { mine, shop, listed, todo, unread } = seller;
  const header = <ScreenHeader title="Bán hàng" onBack={back} />;

  if (!mine.data)
    return (
      <Screen header={header}>
        {mine.error ? (
          <ErrorState error={mine.error} onRetry={mine.reload} />
        ) : (
          <LoadingState label="Đang tải trang bán hàng" />
        )}
      </Screen>
    );

  const post = (href: '/customer/market/selling/product' | '/customer/resale/new') => {
    setPosting(false);
    router.push(href);
  };
  const canPostNew = shop?.status === 'ACTIVE';
  const inspection = inspectionEntry(seller.listings);
  return (
    <Screen
      header={header}
      footer={
        <Button
          label="Đăng món mới"
          onPress={() => (canPostNew ? setPosting(true) : post('/customer/resale/new'))}
        />
      }
    >
      {shop ? (
        <ShopCard shop={shop} onEdit={() => setEditing(true)} />
      ) : (
        <OpenShopCard application={seller.application} />
      )}

      <T kind="heading">Việc cần làm</T>
      <Card>
        <LinkRow
          icon={ShoppingBag}
          title="Đơn bán"
          line={todo ? 'Bàn giao hàng, trả lời yêu cầu trả' : 'Không có đơn nào đang chờ bạn'}
          count={todo}
          onPress={() => router.push('/customer/market/selling/sales')}
        />
        <LinkRow
          icon={MessageCircle}
          title="Tin nhắn của khách"
          line={unread ? 'Khách đang chờ trả lời' : 'Bạn đã đọc hết'}
          count={unread}
          last
          onPress={() =>
            router.push({ pathname: '/customer/community/inbox', params: { tab: 'TRADE' } })
          }
        />
      </Card>

      <T kind="heading">Hàng đang bán</T>
      <Card>
        {shop ? (
          <LinkRow
            icon={Package}
            title="Đồ mới trong gian hàng"
            line={`${shop.productCount} sản phẩm · sửa giá, tồn kho`}
            onPress={() => router.push('/customer/market/selling/products')}
          />
        ) : null}
        <LinkRow
          icon={Tag}
          title="Đồ cũ của tôi"
          line={
            listed === undefined
              ? null
              : listed
                ? `${listed} tin đang đăng`
                : 'Bán lại món không dùng nữa'
          }
          onPress={() => router.push('/customer/resale/mine')}
        />
        <LinkRow
          icon={ClipboardCheck}
          title={inspection.title}
          line={inspection.line}
          last
          onPress={() =>
            inspection.listingId
              ? router.push({
                  pathname: '/customer/resale/[id]',
                  params: { id: inspection.listingId, ...(inspection.inspect && { inspect: '1' }) },
                })
              : router.push('/customer/resale/new')
          }
        />
      </Card>

      <T kind="heading">Tiền bán hàng</T>
      <Card>
        <LinkRow
          icon={Wallet}
          title="Ví"
          line={
            wallet.data
              ? `Đã về ${money(wallet.data.sales.available)} · Đang giữ ${money(wallet.data.sales.pending)}`
              : null
          }
          last
          onPress={() => router.push('/customer/community/wallet')}
        />
      </Card>

      <Sheet open={posting} title="Bạn muốn bán gì?" onClose={() => setPosting(false)}>
        <BigChoice
          icon={Package}
          title="Đồ mới"
          line={`Thêm vào gian hàng ${shop?.name ?? ''}`}
          onPress={() => post('/customer/market/selling/product')}
        />
        <BigChoice
          icon={Tag}
          title="Đồ cũ"
          line="Món ở nhà. Máy giặt, tủ lạnh, máy lạnh có thợ tới kiểm định"
          onPress={() => post('/customer/resale/new')}
        />
      </Sheet>
      {shop ? (
        <ShopEditSheet
          open={editing}
          shop={shop}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            mine.reload();
          }}
        />
      ) : null}
    </Screen>
  );
}

function ShopCard({ shop, onEdit }: { shop: NonNullable<Seller['shop']>; onEdit: () => void }) {
  const suspended = shop.status === 'SUSPENDED';
  return (
    <Card>
      <Row>
        <ItemPhoto path={shop.logoPath} label="Logo" style={{ width: 64, height: 64 }} />
        <View style={{ flex: 1, gap: 4 }}>
          <T kind="heading">{shop.name}</T>
          <Row>
            <Label
              label={suspended ? 'Đang bị treo' : 'Gian hàng của bạn'}
              tone={suspended ? 'warning' : 'success'}
            />
          </Row>
        </View>
      </Row>
      <T kind="small" color="textSecondary">
        {suspended
          ? 'Sản phẩm đã ẩn khỏi chợ. Đơn đã trả tiền bạn vẫn xử lý tiếp nhé.'
          : [
              `Đã bán ${compactCount(shop.soldCount)}`,
              shop.rating
                ? `${ratingText(shop.rating)} điểm từ ${compactCount(shop.ratingCount)} đánh giá`
                : 'Chưa có đánh giá',
            ].join(' · ')}
      </T>
      {suspended ? null : (
        <Row>
          <View style={{ flex: 1 }}>
            <Button
              label="Xem như khách"
              icon={Eye}
              variant="secondary"
              onPress={() =>
                router.push({ pathname: '/customer/market/shop/[id]', params: { id: shop.id } })
              }
            />
          </View>
          <View style={{ flex: 0.6 }}>
            <Button label="Sửa" icon={Pencil} variant="secondary" onPress={onEdit} />
          </View>
        </Row>
      )}
    </Card>
  );
}

function OpenShopCard({ application }: { application: Seller['application'] }) {
  const pending = application?.status === 'PENDING';
  return (
    <Card tone="primarySoft">
      <T kind="heading" color="questionText">
        {pending ? 'Hồ sơ gian hàng đang chờ duyệt' : 'Muốn bán đồ mới?'}
      </T>
      <T color="questionText">
        {pending
          ? `HomeCare đang xem hồ sơ "${application.name}". Trong lúc chờ, bạn vẫn bán đồ cũ được.`
          : 'Mở gian hàng để bán nhiều sản phẩm, nhận đơn và nhờ người khác giới thiệu. Đồ cũ thì đăng bán ngay, không cần gian hàng.'}
      </T>
      <Button
        label={pending ? 'Xem hồ sơ' : 'Mở gian hàng'}
        variant="secondary"
        onPress={() => router.push('/customer/market/selling/shop')}
      />
    </Card>
  );
}
