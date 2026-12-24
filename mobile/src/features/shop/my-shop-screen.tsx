// Cửa hàng của tôi: nộp hồ sơ, xem trạng thái duyệt, vào sản phẩm và đơn, sửa gian hàng.
import { compactCount, ratingText } from '@/features/social/social-logic';
import { router } from 'expo-router';
import { Eye, Package, Pencil, ShoppingBag } from 'lucide-react-native';
import { useState } from 'react';

import {
  BigChoice,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  ScreenHeader,
  T,
  useGoBack,
} from '@/ui';
import { useResource } from '../market/use-resource';
import { ApplicationForm } from './application-form';
import { getMyShop } from './shop-api';
import { ShopEditSheet } from './shop-edit-sheet';

export default function MyShopScreen() {
  const back = useGoBack('/customer/market/selling');
  const state = useResource(getMyShop);
  const [editing, setEditing] = useState(false);
  const header = <ScreenHeader title="Cửa hàng của tôi" onBack={back} />;
  if (!state.data)
    return (
      <Screen header={header}>
        {state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <LoadingState label="Đang tải cửa hàng" />
        )}
      </Screen>
    );
  const { shop, application } = state.data;

  if (!shop)
    return (
      <Screen header={header}>
        {application?.status === 'PENDING' ? (
          <EmptyState
            mood="happy"
            title="Hồ sơ đang chờ duyệt"
            line={`HomeCare đang xem hồ sơ "${application.name}". Duyệt xong bạn đăng sản phẩm được ngay.`}
          >
            <Button label="Xem lại trạng thái" variant="secondary" onPress={state.reload} />
          </EmptyState>
        ) : (
          <>
            {application?.status === 'REJECTED' ? (
              <Card tone="warningSoft">
                <T kind="bodyBold" color="warning">
                  Hồ sơ trước chưa được duyệt
                </T>
                <T>{application.rejectReason}</T>
              </Card>
            ) : (
              <T color="textSecondary">
                Mở cửa hàng để bán đồ mới, đặt hoa hồng cho người giới thiệu sản phẩm của bạn.
              </T>
            )}
            <ApplicationForm onSent={state.reload} />
          </>
        )}
      </Screen>
    );

  const suspended = shop.status === 'SUSPENDED';
  return (
    <Screen
      header={header}
      footer={
        suspended ? undefined : (
          <Button
            label="Thêm sản phẩm"
            onPress={() => router.push('/customer/market/selling/product')}
          />
        )
      }
    >
      {suspended ? (
        <Card tone="warningSoft">
          <T kind="bodyBold" color="warning">
            Cửa hàng đang bị tạm treo
          </T>
          <T kind="small">Sản phẩm đã ẩn khỏi chợ. Đơn đã trả tiền bạn vẫn xử lý tiếp nhé.</T>
        </Card>
      ) : null}
      <Card>
        <T kind="heading">{shop.name}</T>
        <T kind="small" color="textSecondary">
          {shop.productCount} sản phẩm · Đã bán {compactCount(shop.soldCount)}
          {shop.rating ? ` · ${ratingText(shop.rating)} điểm` : ''}
        </T>
      </Card>
      <BigChoice
        icon={ShoppingBag}
        title="Đơn cần xử lý"
        line="Bàn giao hàng, trả lời yêu cầu trả"
        onPress={() => router.push('/customer/market/selling/sales')}
      />
      <BigChoice
        icon={Package}
        title="Sản phẩm"
        line="Sửa giá, tồn kho, ẩn hoặc đăng"
        onPress={() => router.push('/customer/market/selling/products')}
      />
      <BigChoice
        icon={Eye}
        title="Xem gian hàng"
        line="Người mua đang thấy như thế này"
        onPress={() =>
          router.push({ pathname: '/customer/market/shop/[id]', params: { id: shop.id } })
        }
      />
      <BigChoice
        icon={Pencil}
        title="Sửa gian hàng"
        line="Tên, giới thiệu, logo, ảnh bìa"
        onPress={() => setEditing(true)}
      />
      <ShopEditSheet
        open={editing}
        shop={shop}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          state.reload();
        }}
      />
    </Screen>
  );
}
