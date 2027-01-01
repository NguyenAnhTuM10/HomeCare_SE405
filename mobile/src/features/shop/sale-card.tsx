// Một đơn bán: người nhận, món, tiền người bán nhận và thao tác đúng với trạng thái.
import type { ReturnReply, SellerOrderView } from '@homecare/shared';
import { useState } from 'react';

import { Button, Card, Field, Row, T, Tag } from '@/ui';
import { ItemPhoto } from '../market/item-tile';
import { vnd } from '../market/market-logic';
import {
  dateTime,
  returnCostLine,
  returnReasonLabels,
  returnStatusLabels,
  statusLabels,
} from '../orders/order-logic';
import { MoneyRow, OrderItemRow } from '../orders/order-lines';
import { handover, replyReturn } from '../orders/orders-api';
import { useAction } from '../orders/use-action';

export function needsAction({ status, returnRequest }: SellerOrderView) {
  return (
    status === 'AWAITING_PICKUP' ||
    returnRequest?.status === 'OPEN' ||
    returnRequest?.status === 'RETURNING'
  );
}

export function SaleCard({ sale, onChanged }: { sale: SellerOrderView; onChanged: () => void }) {
  const [note, setNote] = useState('');
  const action = useAction();
  const request = sale.returnRequest;
  const cost = returnCostLine(sale);
  const run = (work: () => Promise<void>) =>
    action.run(async () => {
      await work();
      setNote('');
      onChanged();
    });
  const reply = (kind: ReturnReply['action']) =>
    void run(() => replyReturn(sale.id, { action: kind, note: note.trim() }));

  return (
    <Card>
      <Tag label={statusLabels[sale.status]} />
      {sale.recipient ? (
        <T kind="small" color="textSecondary">
          Giao cho {sale.recipient.name}, {sale.recipient.addressText}
        </T>
      ) : null}
      {sale.items.map((item) => (
        <OrderItemRow key={item.ref.id + item.variantId} item={item} />
      ))}
      {sale.sellerNet !== null && sale.status !== 'CANCELLED' && sale.status !== 'RETURNED' ? (
        <MoneyRow label="Bạn nhận" amount={sale.sellerNet} strong />
      ) : null}
      {sale.status === 'AWAITING_PICKUP' ? (
        <Button
          label="Đã bàn giao cho hãng"
          loading={action.busy}
          onPress={() => void run(() => handover(sale.id))}
        />
      ) : null}
      {request ? (
        <>
          <T kind="bodyBold" color="warning">
            Người mua báo: {returnReasonLabels[request.reason]}
          </T>
          <T kind="small">{request.note}</T>
          <Row style={{ flexWrap: 'wrap' }}>
            {request.photoKeys.map((key, i) => (
              <ItemPhoto
                key={key}
                // Ảnh chỉ người bán, người mua của đơn và admin đọc được.
                path={`/orders/${sale.id}/photos/${key.split('/').pop()!.replace('.jpg', '')}`}
                label={`Ảnh người mua gửi ${i + 1}`}
                style={{ width: 96, height: 96 }}
              />
            ))}
          </Row>
          <T kind="small" color="textSecondary">
            {returnStatusLabels[request.status]}
            {request.status === 'OPEN' ? ` · Trả lời trước ${dateTime(request.respondBy)}` : ''}
          </T>
          {cost ? <T kind="small">{cost}</T> : null}
        </>
      ) : null}
      {request?.status === 'OPEN' || request?.status === 'RETURNING' ? (
        <>
          <Field
            label="Ghi chú cho người mua"
            value={note}
            onChangeText={setNote}
            maxLength={1000}
          />
          {request.status === 'OPEN' ? (
            <>
              <Button
                label="Đồng ý trả hàng"
                variant="success"
                disabled={!note.trim()}
                loading={action.busy}
                onPress={() => reply('ACCEPT')}
              />
              <Button
                label="Không đồng ý, nhờ HomeCare xem"
                variant="secondary"
                disabled={!note.trim() || action.busy}
                onPress={() => reply('DISPUTE')}
              />
            </>
          ) : (
            <Button
              label="Đã nhận lại hàng"
              variant="success"
              disabled={!note.trim()}
              loading={action.busy}
              onPress={() => reply('RECEIVED')}
            />
          )}
        </>
      ) : null}
      {sale.refund ? <T kind="small">Hoàn cho người mua {vnd(sale.refund.amount)}</T> : null}
      {action.error ? <T color="warning">{action.error}</T> : null}
    </Card>
  );
}
