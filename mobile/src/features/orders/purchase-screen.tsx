// Chi tiết đơn mua: bản đồ đường giao hàng, món, tiền; xác nhận đã nhận, trả hàng, đánh giá, đặt thợ lắp.
import { MOBILE_PAYMENT_RETURN_URL, ServerEvent, type SellerOrderView } from '@homecare/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { Home, PackageCheck, Truck, Wallet } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { openPayment } from '@/lib/open-payment';
import { useRealtime } from '@/lib/realtime/hooks';
import {
  Button,
  Card,
  Chip,
  Confetti,
  DeliveryMap,
  ErrorState,
  LoadingState,
  Mascot,
  ProgressBar,
  Row,
  Screen,
  ScreenHeader,
  sound,
  T,
  useGoBack,
} from '@/ui';
import { vnd } from '../market/market-logic';
import { useResource } from '../market/use-resource';
import {
  canReturn,
  dateTime,
  mapStops,
  needsInstaller,
  orderHeadline,
  returnReasonLabels,
  returnStatusLabels,
  statusLabels,
} from './order-logic';
import { MoneyRow, OrderItemRow } from './order-lines';
import { cancelOrder, confirmReceived, getPurchase, isOrderSettled } from './orders-api';
import { ReturnSheet } from './return-sheet';
import { ReviewSheet } from './review-sheet';
import { useAction } from './use-action';

export default function PurchaseScreen() {
  const { id, group, paid } = useLocalSearchParams<{ id: string; group?: string; paid?: string }>();
  const back = useGoBack('/customer/market/orders');
  const load = useCallback(() => getPurchase(id), [id]);
  const order = useResource(load);
  useRealtime(ServerEvent.ORDER_UPDATED, order.reload);
  const [picked, setPicked] = useState<string>();
  const [sheet, setSheet] = useState<'return' | 'review' | 'cancel' | null>(null);
  const [party, setParty] = useState(false);
  const action = useAction();

  const header = <ScreenHeader title="Đơn của bạn" onBack={back} />;
  if (!order.data)
    return (
      <Screen header={header}>
        {order.error ? (
          <ErrorState error={order.error} onRetry={order.reload} />
        ) : (
          <LoadingState label="Đang tải đơn" />
        )}
      </Screen>
    );

  const { groups, paymentUrl, holdUntil } = order.data;
  const current = groups.find((g) => g.id === (picked ?? group)) ?? (groups[0] as SellerOrderView);
  const paying = current.status === 'PENDING_PAYMENT';
  const request = current.returnRequest;

  const done = (work: () => Promise<void>) =>
    action.run(async () => {
      await work();
      setSheet(null);
      order.reload();
    });

  const primary = paying ? (
    paymentUrl ? (
      <Button
        label={`Thanh toán ${vnd(order.data.total)}`}
        loading={action.busy}
        onPress={() =>
          void done(async () => {
            await openPayment(paymentUrl, MOBILE_PAYMENT_RETURN_URL, () => isOrderSettled(id));
          })
        }
      />
    ) : null
  ) : current.status === 'DELIVERED' && !request ? (
    <Button
      label="Đã nhận đúng hàng"
      loading={action.busy}
      onPress={() =>
        void done(async () => {
          await confirmReceived(current.id);
          sound('cash');
          setParty(true);
        })
      }
    />
  ) : current.status === 'COMPLETED' && !current.review ? (
    <Button label="Đánh giá đơn" onPress={() => setSheet('review')} />
  ) : needsInstaller(current) ? (
    <Button label="Đặt thợ lắp" onPress={() => router.push('/customer/booking')} />
  ) : null;
  const secondaryInstall =
    needsInstaller(current) &&
    (current.status === 'DELIVERED' || (current.status === 'COMPLETED' && !current.review));

  const stops = mapStops(
    current.status,
    current.events.map((e) => e.stage),
  );
  const closed = current.status === 'CANCELLED' || current.status === 'RETURNED';
  const held = !paying && !closed && current.status !== 'COMPLETED';

  return (
    <Screen
      header={header}
      footer={
        primary || action.error ? (
          <>
            {action.error ? (
              <T kind="small" color="warning" accessibilityLiveRegion="polite">
                {action.error}
              </T>
            ) : null}
            {primary}
          </>
        ) : undefined
      }
    >
      {/* Vừa trả tiền xong ở cổng quay về thì mừng một nhịp. */}
      {party || (paid && current.status === 'AWAITING_PICKUP') ? <Confetti /> : null}
      {groups.length > 1 ? (
        <Row style={{ flexWrap: 'wrap' }}>
          {groups.map((g) => (
            <Chip
              key={g.id}
              label={g.seller.name}
              active={g.id === current.id}
              onPress={() => setPicked(g.id)}
            />
          ))}
        </Row>
      ) : null}
      <Card>
        <Row>
          <Mascot
            mood={current.status === 'COMPLETED' ? 'cheer' : closed ? 'think' : 'happy'}
            size={52}
          />
          <View style={{ flex: 1, gap: 4 }}>
            <T kind="heading">{orderHeadline(current)}</T>
            <T kind="small" color="textSecondary">
              {held
                ? current.status === 'DELIVERED'
                  ? `Bấm "Đã nhận đúng hàng" để HomeCare chuyển tiền cho người bán.`
                  : `HomeCare đang giữ ${vnd(current.total)}, người bán chưa nhận tiền.`
                : paying
                  ? `Giữ hàng tới ${dateTime(holdUntil)}`
                  : statusLabels[current.status]}
            </T>
            {!closed ? <ProgressBar value={stops.filter((s) => s === 'done').length / 4} /> : null}
          </View>
        </Row>
      </Card>
      {!closed ? (
        <View style={{ height: 440, borderRadius: 24, overflow: 'hidden' }}>
          <DeliveryMap
            stops={[
              { label: 'Đã trả tiền', icon: Wallet, state: stops[0]! },
              { label: 'Người bán giao hàng', icon: PackageCheck, state: stops[1]! },
              { label: 'Đang giao tới bạn', icon: Truck, state: stops[2]! },
              { label: 'Nhận hàng ở nhà', icon: Home, state: stops[3]! },
            ]}
          />
        </View>
      ) : null}
      {current.trackingNo ? (
        <T kind="small" color="textSecondary">
          Mã vận đơn {current.trackingNo}
        </T>
      ) : null}

      {request ? (
        <Card tone="backgroundElement">
          <T kind="bodyBold">{returnReasonLabels[request.reason]}</T>
          <T>{returnStatusLabels[request.status]}</T>
          <T kind="small" color="textSecondary">
            {request.decisionNote ?? `Người bán trả lời trước ${dateTime(request.respondBy)}`}
          </T>
        </Card>
      ) : null}
      {current.refund ? (
        <Card tone="successSoft">
          <T kind="bodyBold" color="success">
            {current.refund.status === 'SUCCEEDED' ? 'Đã hoàn' : 'Đang hoàn'}{' '}
            {vnd(current.refund.amount)}
          </T>
        </Card>
      ) : null}

      <Card>
        {current.items.map((item) => (
          <OrderItemRow key={item.ref.id + item.variantId} item={item} />
        ))}
        <MoneyRow label="Tiền hàng" amount={current.subtotal} />
        <MoneyRow label="Giao hàng" amount={current.shipping} />
        {current.protection ? (
          <MoneyRow label="Phí bảo vệ người mua" amount={current.protection} />
        ) : null}
        <MoneyRow label="Tổng" amount={current.total} strong />
      </Card>

      {current.review ? (
        <T color="textSecondary">Bạn đã đánh giá {current.review.rating} sao.</T>
      ) : null}
      {secondaryInstall ? (
        <Button
          label="Đặt thợ lắp"
          variant="secondary"
          onPress={() => router.push('/customer/booking')}
        />
      ) : null}
      {canReturn(current) ? (
        <Button label="Báo lỗi, trả hàng" variant="secondary" onPress={() => setSheet('return')} />
      ) : null}
      {paying || current.status === 'AWAITING_PICKUP' ? (
        sheet === 'cancel' ? (
          <Card tone="warningSoft">
            <T kind="bodyBold">Hủy đơn này?</T>
            <Button label="Giữ đơn" variant="secondary" onPress={() => setSheet(null)} />
            <Button
              label="Hủy đơn"
              variant="danger"
              loading={action.busy}
              onPress={() => void done(() => cancelOrder(current.id))}
            />
          </Card>
        ) : (
          <Button label="Hủy đơn" variant="ghost" onPress={() => setSheet('cancel')} />
        )
      ) : null}

      <ReturnSheet
        open={sheet === 'return'}
        orderId={current.id}
        onClose={() => setSheet(null)}
        onDone={() => {
          setSheet(null);
          order.reload();
        }}
      />
      <ReviewSheet
        open={sheet === 'review'}
        orderId={current.id}
        onClose={() => setSheet(null)}
        onDone={() => {
          setSheet(null);
          order.reload();
        }}
      />
    </Screen>
  );
}
