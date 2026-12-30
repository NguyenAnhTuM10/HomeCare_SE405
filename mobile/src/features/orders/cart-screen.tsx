// Giỏ nhiều người bán: báo rõ từng món đổi giá hoặc hết hàng, chọn địa chỉ đã lưu, xem trước rồi đặt.
// Tiền và phí đều do server tính; app chỉ gửi giá đang thấy để server phát hiện đã đổi.
import { itemRefKey, MOBILE_PAYMENT_RETURN_URL } from '@homecare/shared';
import { router } from 'expo-router';
import { MapPin, Minus, Plus, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { listAddresses } from '@/features/customer/address/address-api';
import { ApiError } from '@/lib/api-client';
import { openPayment } from '@/lib/open-payment';
import {
  Button,
  Card,
  ChoiceRow,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingState,
  Row,
  Screen,
  ScreenHeader,
  Sheet,
  T,
  useGoBack,
} from '@/ui';
import { vnd } from '../market/market-logic';
import { RelatedStrip } from '../market/related-strip';
import { useLoad } from '@/lib/query';
import { lineProblem, toCartLine, type CartEntry } from './order-logic';
import { HeldMoneyNote, LineRow, MoneyRow } from './order-lines';
import {
  checkout,
  isOrderSettled,
  loadCart,
  previewOrder,
  putCart,
  removeCart,
} from './orders-api';
import { errorText, useAction } from './use-action';
import { openTab } from '@/lib/navigation';

export default function CartScreen() {
  const back = useGoBack('/customer/market');
  const cart = useLoad('cart-detail', loadCart);
  const addresses = useLoad('addresses', listAddresses);
  const [chosen, setChosen] = useState<string>();
  const [picking, setPicking] = useState(false);
  const action = useAction();

  const entries = cart.data ?? [];
  const ready = entries.filter((e) => !lineProblem(e));
  const address =
    addresses.data?.find((a) => a.id === chosen) ??
    addresses.data?.find((a) => a.isDefault) ??
    addresses.data?.[0];
  const items = ready.map((e) => toCartLine(e, e.price!));
  const body = address && items.length ? { addressId: address.id, items } : null;
  const preview = usePreview(body ? JSON.stringify(body) : '', cart.reload);

  const change = (work: () => Promise<void>) => action.run(work);

  async function pay() {
    if (!body) return;
    await action.run(async () => {
      try {
        const order = await checkout(body);
        if (order.paymentUrl) {
          // Cổng đóng hay người mua quay về đều mở trang đơn; trạng thái thật đọc từ server.
          await openPayment(order.paymentUrl, MOBILE_PAYMENT_RETURN_URL, () =>
            isOrderSettled(order.id),
          ).catch(() => undefined);
        }
        router.replace({
          pathname: '/customer/market/orders/[id]',
          params: { id: order.id, paid: '1' },
        });
      } catch (e) {
        // Giá đổi hoặc hết hàng: tải lại giỏ để chỉ ra đúng món.
        if (e instanceof ApiError && e.status === 409) cart.reload();
        throw e;
      }
    });
  }

  const header = <ScreenHeader title="Giỏ hàng" onBack={back} />;
  if (!cart.data)
    return (
      <Screen header={header}>
        {cart.error ? (
          <ErrorState error={cart.error} onRetry={cart.reload} />
        ) : (
          <LoadingState label="Đang tải giỏ hàng" />
        )}
      </Screen>
    );
  if (!entries.length)
    return (
      <Screen header={header}>
        <EmptyState title="Giỏ đang trống" line="Vào chợ chọn một món cho nhà mình nhé.">
          <Button label="Mở chợ" onPress={() => openTab('/customer/market')} />
        </EmptyState>
      </Screen>
    );

  const sellers = [...new Set(entries.map((e) => e.card.seller?.name ?? 'Người bán'))];
  const noAddress = addresses.data && !addresses.data.length;
  return (
    <Screen
      header={header}
      footer={
        <>
          {action.error ? (
            <T kind="small" color="warning" accessibilityLiveRegion="polite">
              {action.error}
            </T>
          ) : null}
          {noAddress ? (
            <Button
              label="Thêm địa chỉ nhận"
              onPress={() => router.push('/customer/address-book')}
            />
          ) : (
            <Button
              label={preview.data ? `Thanh toán ${vnd(preview.data.total)}` : 'Thanh toán'}
              disabled={!preview.data || !ready.length}
              loading={action.busy}
              onPress={() => void pay()}
            />
          )}
        </>
      }
    >
      {sellers.map((seller) => (
        <Card key={seller}>
          <T kind="heading">{seller}</T>
          {entries
            .filter((e) => (e.card.seller?.name ?? 'Người bán') === seller)
            .map((entry) => (
              <CartRow
                key={entry.id}
                entry={entry}
                busy={action.busy}
                onQty={(qty) =>
                  change(() => putCart(toCartLine({ ...entry, qty }, entry.seenPrice)))
                }
                onAccept={(price, qty) =>
                  change(() => putCart(toCartLine({ ...entry, qty }, price)))
                }
                onRemove={() => change(() => removeCart(entry.id))}
              />
            ))}
        </Card>
      ))}

      <Card>
        <Row>
          <View style={{ flex: 1 }}>
            <T kind="bodyBold">Nhận hàng tại</T>
            <T kind="small" color="textSecondary">
              {address
                ? [address.line1, address.ward, address.district, address.city]
                    .filter(Boolean)
                    .join(', ')
                : addresses.error
                  ? errorText(addresses.error)
                  : noAddress
                    ? 'Bạn chưa lưu địa chỉ nào'
                    : 'Đang tải địa chỉ…'}
            </T>
          </View>
          <IconButton
            icon={MapPin}
            label="Đổi địa chỉ nhận"
            color="primary"
            onPress={() => setPicking(true)}
          />
        </Row>
      </Card>

      {preview.data ? (
        <Card>
          {preview.data.groups.map((group) => (
            <View key={group.seller.name + group.channel} style={{ gap: 4 }}>
              <T kind="bodyBold">{group.seller.name}</T>
              <MoneyRow label="Tiền hàng" amount={group.subtotal} />
              <MoneyRow label="Giao hàng" amount={group.shipping} />
              {group.protection ? (
                <MoneyRow label="Phí bảo vệ người mua" amount={group.protection} />
              ) : null}
            </View>
          ))}
          <MoneyRow label="Tổng thanh toán" amount={preview.data.total} strong />
        </Card>
      ) : preview.error ? (
        <Card tone="warningSoft">
          <T color="warning">{preview.error}</T>
          <Button label="Tính lại" variant="secondary" onPress={preview.retry} />
        </Card>
      ) : body ? (
        <LoadingState label="Đang tính phí giao" rows={1} />
      ) : null}
      {preview.data ? (
        <HeldMoneyNote hasUsed={preview.data.groups.some((g) => g.protection > 0)} />
      ) : null}

      <RelatedStrip title="Có thể bạn cũng thích" item={entries.at(-1)!.ref} />

      <Sheet open={picking} title="Địa chỉ nhận" onClose={() => setPicking(false)}>
        {addresses.data?.map((a) => (
          <ChoiceRow
            key={a.id}
            title={a.label || a.line1}
            hint={[a.line1, a.ward, a.district, a.city].filter(Boolean).join(', ')}
            selected={address?.id === a.id}
            onPress={() => {
              setChosen(a.id);
              setPicking(false);
            }}
          />
        ))}
        <Button
          label="Quản lý sổ địa chỉ"
          variant="ghost"
          onPress={() => {
            setPicking(false);
            router.push('/customer/address-book');
          }}
        />
      </Sheet>
    </Screen>
  );
}

function CartRow({
  entry,
  busy,
  onQty,
  onAccept,
  onRemove,
}: {
  entry: CartEntry;
  busy: boolean;
  onQty: (qty: number) => void;
  onAccept: (price: number, qty: number) => void;
  onRemove: () => void;
}) {
  const problem = lineProblem(entry);
  const product = entry.ref.kind === 'PRODUCT';
  return (
    <View style={{ gap: 4 }} key={itemRefKey(entry.ref)}>
      <LineRow
        photoPath={entry.card.photoPath}
        title={entry.card.title ?? 'Món không còn hiển thị'}
        detail={entry.variantLabel}
        price={vnd((entry.price ?? entry.seenPrice) * entry.qty)}
      >
        <Row>
          {product && problem?.kind !== 'gone' ? (
            <>
              <IconButton
                icon={Minus}
                label="Bớt một"
                onPress={() => entry.qty > 1 && !busy && onQty(entry.qty - 1)}
              />
              <T kind="heading">{entry.qty}</T>
              <IconButton
                icon={Plus}
                label="Thêm một"
                onPress={() => entry.qty < entry.stock && !busy && onQty(entry.qty + 1)}
              />
            </>
          ) : null}
          <View style={{ flex: 1 }} />
          <IconButton icon={Trash2} label="Bỏ khỏi giỏ" onPress={() => !busy && onRemove()} />
        </Row>
      </LineRow>
      {problem ? (
        <Card tone="warningSoft">
          <T kind="bodyBold" color="warning">
            {problem.message}
          </T>
          {problem.kind === 'price' ? (
            <Button
              label="Dùng giá mới"
              variant="secondary"
              disabled={busy}
              onPress={() => onAccept(problem.price, entry.qty)}
            />
          ) : problem.kind === 'stock' ? (
            <Button
              label={`Lấy ${problem.max} món`}
              variant="secondary"
              disabled={busy}
              onPress={() => onAccept(entry.price!, problem.max)}
            />
          ) : (
            <T kind="small" color="textSecondary">
              Món này không tính vào lần đặt.
            </T>
          )}
        </Card>
      ) : null}
    </View>
  );
}

/** Xem trước phí theo (địa chỉ, món); đổi là tính lại. */
function usePreview(key: string, reloadCart: () => void) {
  const [state, setState] = useState<{
    key: string;
    data?: Awaited<ReturnType<typeof previewOrder>>;
    error?: string;
  }>({ key: '' });
  const [version, setVersion] = useState(0);
  const reload = useCallback(reloadCart, [reloadCart]);
  useEffect(() => {
    if (!key) return;
    let active = true;
    previewOrder(JSON.parse(key)).then(
      (data) => active && setState({ key, data }),
      (e: unknown) => {
        if (!active) return;
        setState({ key, error: errorText(e) });
        if (e instanceof ApiError && e.status === 409) reload();
      },
    );
    return () => {
      active = false;
    };
  }, [key, version, reload]);
  const current = key && state.key === key;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : undefined,
    retry: () => {
      setState({ key: '' });
      setVersion((v) => v + 1);
    },
  };
}
