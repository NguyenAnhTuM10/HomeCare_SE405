// Mở gian hàng: nộp hồ sơ và xem trạng thái duyệt. Đã có gian hàng thì mọi việc nằm ở trang Bán hàng.
import { Redirect } from 'expo-router';

import {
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
import { useLoad } from '@/lib/query';
import { ApplicationForm } from './application-form';
import { getMyShop } from './shop-api';

export default function OpenShopScreen() {
  const back = useGoBack('/customer/market/selling');
  const state = useLoad('my-shop', getMyShop);
  const header = <ScreenHeader title="Mở gian hàng" onBack={back} />;
  if (!state.data)
    return (
      <Screen header={header}>
        {state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <LoadingState label="Đang tải hồ sơ" />
        )}
      </Screen>
    );
  const { shop, application } = state.data;
  if (shop) return <Redirect href="/customer/market/selling" />;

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
              Mở gian hàng để bán đồ mới, đặt hoa hồng cho người giới thiệu sản phẩm của bạn.
            </T>
          )}
          <ApplicationForm onSent={state.reload} />
        </>
      )}
    </Screen>
  );
}
