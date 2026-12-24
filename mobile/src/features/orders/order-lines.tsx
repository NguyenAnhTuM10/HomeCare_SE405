// Dòng hàng và bảng tiền dùng chung cho giỏ, đơn mua và đơn bán.
import type { OrderLineView } from '@homecare/shared';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Row, Spacing, T } from '@/ui';
import { ItemPhoto } from '../market/item-tile';
import { vnd } from '../market/market-logic';

export function LineRow({
  photoPath,
  title,
  detail,
  price,
  children,
}: {
  photoPath: string | null;
  title: string;
  detail?: string | null;
  price: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.line}>
      <ItemPhoto path={photoPath} style={styles.photo} />
      <View style={styles.text}>
        <T kind="bodyBold" numberOfLines={2}>
          {title}
        </T>
        {detail ? (
          <T kind="small" color="textSecondary">
            {detail}
          </T>
        ) : null}
        <T kind="heading">{price}</T>
        {children}
      </View>
    </View>
  );
}

export const OrderItemRow = ({ item }: { item: OrderLineView }) => (
  <LineRow
    photoPath={item.photoPath}
    title={item.title}
    detail={[item.variantLabel, `Số lượng ${item.qty}`].filter(Boolean).join(' · ')}
    price={vnd(item.unitPrice * item.qty)}
  />
);

export function MoneyRow({
  label,
  amount,
  strong,
}: {
  label: string;
  amount: number;
  strong?: boolean;
}) {
  return (
    <Row style={styles.money}>
      <T
        color={strong ? 'text' : 'textSecondary'}
        kind={strong ? 'bodyBold' : 'body'}
        style={styles.flex}
      >
        {label}
      </T>
      <T kind={strong ? 'heading' : 'bodyBold'}>{vnd(amount)}</T>
    </Row>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', gap: Spacing.three },
  photo: { width: 76, height: 76 },
  text: { flex: 1, gap: Spacing.half },
  money: { alignItems: 'baseline' },
  flex: { flex: 1 },
});
