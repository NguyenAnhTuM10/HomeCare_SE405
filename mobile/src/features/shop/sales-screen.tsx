// Đơn bán: việc cần làm lên trước (bàn giao, trả lời yêu cầu trả, xác nhận nhận lại).
import { ServerEvent, type SellerOrderView } from '@homecare/shared';
import { useState } from 'react';

import { useRealtime } from '@/lib/realtime/hooks';
import {
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  Row,
  Screen,
  ScreenHeader,
  useGoBack,
} from '@/ui';
import { useResource } from '../market/use-resource';
import { listSales } from '../orders/orders-api';
import { needsAction, SaleCard } from './sale-card';

export default function SalesScreen() {
  const back = useGoBack('/customer/market/selling/shop');
  const sales = useResource(listSales);
  useRealtime(ServerEvent.ORDER_UPDATED, sales.reload);
  const [all, setAll] = useState(false);
  // Đơn chưa trả tiền thì người bán chưa cần làm gì.
  const list: SellerOrderView[] = (sales.data ?? []).filter((s) =>
    all ? s.status !== 'PENDING_PAYMENT' : needsAction(s),
  );
  return (
    <Screen header={<ScreenHeader title="Đơn bán" onBack={back} />}>
      <Row>
        <Chip label="Cần xử lý" active={!all} onPress={() => setAll(false)} />
        <Chip label="Tất cả" active={all} onPress={() => setAll(true)} />
      </Row>
      {!sales.data ? (
        sales.error ? (
          <ErrorState error={sales.error} onRetry={sales.reload} />
        ) : (
          <LoadingState label="Đang tải đơn" />
        )
      ) : !list.length ? (
        <EmptyState
          mood="happy"
          title={all ? 'Chưa có đơn nào' : 'Không còn đơn cần xử lý'}
          line="Có đơn mới thì sẽ hiện ở đây."
        />
      ) : (
        list.map((sale) => <SaleCard key={sale.id} sale={sale} onChanged={sales.reload} />)
      )}
    </Screen>
  );
}
