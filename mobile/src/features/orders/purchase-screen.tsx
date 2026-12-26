// Chi tiết đơn mua: bản đồ đường giao hàng, món, tiền; xác nhận đã nhận, trả hàng, đánh giá, đặt thợ lắp.
import { MOBILE_PAYMENT_RETURN_URL, ServerEvent, type SellerOrderView } from '@homecare/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { Home, MessageCircle, PackageCheck, Truck, Wallet } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { PaymentResult } from '@/components/PaymentResult';
import { useShopChat } from '@/features/social/use-shop-chat';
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
import { useLoad } from '@/lib/query';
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
import { openTab } from '@/lib/navigation';

export default function PurchaseScreen() {
  const { id, group, paid } = useLocalSearchParams<{ id: string; group?: string; paid?: string }>();
  const back = useGoBack('/customer/market/orders');
  const order = useLoad(`purchase:${id}`, () => getPurchase(id));
  useRealtime(ServerEvent.ORDER_UPDATED, order.reload);
  const [picked, setPicked] = useState<string>();
  const [sheet, setSheet] = useState<'return' | 'review' | 'cancel' | null>(null);
  const [party, setParty] = useState(false);
  const action = useAction();
  const chat = useShopChat();
  // Vừa rời cổng thanh toán (từ giỏ hoặc từ nút trả lại ở đây): báo kết quả một lần.
  const [receipt, setReceipt] = useState(!!paid);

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

  const { groups, paymentUrl, holdUntil, paymentStatus, total } = order.data;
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
            setReceipt(true);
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
    <Button label="Đặt thợ lắp" onPress={() => openTab('/customer/booking')} />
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
      {party ? <Confetti /> : null}
      {receipt && paymentStatus === 'SUCCEEDED' ? (
        <PaymentResult
          receipt={{
            ok: true,
            amount: vnd(total),
            rows: [
              ['Trả cho', groups.map((g) => g.seller.name).join(', ')],
              ['Đặt lúc', dateTime(order.data.createdAt)],
            ],
            next: 'HomeCare giữ số tiền này, chỉ chuyển cho người bán khi bạn bấm đã nhận đúng hàng.',
          }}
          primary={{ label: 'Xem đơn hàng', onPress: () => setReceipt(false) }}
          secondary={{
            label: 'Tiếp tục mua sắm',
            onPress: () => {
              setReceipt(false);
              openTab('/customer/market');
            },
          }}
          onClose={() => setReceipt(false)}
        />
      ) : null}
      {receipt && paymentStatus !== 'SUCCEEDED' ? (
        <Card tone="warningSoft">
          <T kind="bodyBold" color="warning" accessibilityLiveRegion="polite">
            {paying ? 'Bạn chưa thanh toán xong' : 'Thanh toán chưa thành công'}
          </T>
          <T>
            {paying
              ? `Chưa trừ tiền hoặc cổng chưa báo về. Bạn trả tiếp được tới ${dateTime(holdUntil)}.`
              : 'Đơn đã hủy và món được trả lại chợ. Bạn đặt lại khi sẵn sàng nhé.'}
          </T>
        </Card>
      ) : null}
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
            {current.refund.toWallet ? ' vào Ví' : ''}
          </T>
          {current.refund.toWallet && current.refund.status === 'SUCCEEDED' ? (
            <Button
              label="Mở Ví"
              variant="ghost"
              onPress={() => router.push('/customer/community/wallet')}
            />
          ) : null}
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

      {current.seller.shopId ? (
        <Button
          label="Nhắn người bán"
          icon={MessageCircle}
          variant="secondary"
          loading={chat.busy}
          onPress={() => void chat.open(current.seller.shopId!, current.items[0]?.ref)}
        />
      ) : null}
      {chat.error ? <T color="warning">{chat.error}</T> : null}
      {current.review ? (
        <T color="textSecondary">Bạn đã đánh giá {current.review.rating} sao.</T>
      ) : null}
      {secondaryInstall ? (
        <Button
          label="Đặt thợ lắp"
          variant="secondary"
          onPress={() => openTab('/customer/booking')}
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
