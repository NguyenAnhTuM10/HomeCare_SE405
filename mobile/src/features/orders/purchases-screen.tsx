// Đơn mua: mỗi đơn con một thẻ, lọc theo trạng thái; tự cập nhật khi server báo đơn đổi.
import { ServerEvent } from '@homecare/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { useRealtime } from '@/lib/realtime/hooks';
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  Row,
  Screen,
  ScreenHeader,
  T,
  Tag,
  useGoBack,
} from '@/ui';
import { vnd } from '../market/market-logic';
import { useLoad } from '@/lib/query';
import { dateTime, inTab, ORDER_TABS, statusLabels, tabLabels, type OrderTab } from './order-logic';
import { LineRow } from './order-lines';
import { listPurchases } from './orders-api';
import { openTab } from '@/lib/navigation';

export default function PurchasesScreen() {
  const back = useGoBack('/customer/market');
  const orders = useLoad('purchases', listPurchases);
  useRealtime(ServerEvent.ORDER_UPDATED, orders.reload);
  const [tab, setTab] = useState<OrderTab>('ALL');
  const groups = (orders.data ?? [])
    .flatMap((order) => order.groups.map((group) => ({ order, group })))
    .filter(({ group }) => inTab(tab, group.status));

  return (
    <Screen header={<ScreenHeader title="Đơn mua" onBack={back} />}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Row>
          {ORDER_TABS.map((t) => (
            <Chip key={t} label={tabLabels[t]} active={tab === t} onPress={() => setTab(t)} />
          ))}
        </Row>
      </ScrollView>
      {!orders.data ? (
        orders.error ? (
          <ErrorState error={orders.error} onRetry={orders.reload} />
        ) : (
          <LoadingState label="Đang tải đơn" />
        )
      ) : !groups.length ? (
        <EmptyState title="Chưa có đơn nào ở đây" line="Đơn bạn đặt sẽ hiện ở mục này.">
          <Button label="Mở chợ" onPress={() => openTab('/customer/market')} />
        </EmptyState>
      ) : (
        groups.map(({ order, group }) => (
          <Pressable
            key={group.id}
            accessibilityRole="button"
            accessibilityLabel={`Đơn của ${group.seller.name}, ${statusLabels[group.status]}`}
            onPress={() =>
              router.push({
                pathname: '/customer/market/orders/[id]',
                params: { id: order.id, group: group.id },
              })
            }
          >
            <Card>
              <Row>
                <View style={{ flex: 1 }}>
                  <T kind="bodyBold">{group.seller.name}</T>
                  <T kind="small" color="textSecondary">
                    {dateTime(group.createdAt)}
                  </T>
                </View>
                <Tag
                  label={statusLabels[group.status]}
                  tone={group.status === 'COMPLETED' ? 'success' : 'primary'}
                />
              </Row>
              {group.items.map((item) => (
                <LineRow
                  key={item.ref.id + item.variantId}
                  photoPath={item.photoPath}
                  title={item.title}
                  detail={item.variantLabel}
                  price={vnd(item.unitPrice * item.qty)}
                />
              ))}
              <T kind="bodyBold">Tổng {vnd(group.total)}</T>
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}
