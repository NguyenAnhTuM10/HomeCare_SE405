// Một phân loại khi sửa sản phẩm: đổi giá (kèm bản đang thấy) và cộng trừ tồn, không ghi đè số tồn.
import type { ShopVariant } from '@homecare/shared';
import { useState } from 'react';

import { Button, Card, Field, T } from '@/ui';
import { vnd } from '../market/market-logic';
import { useAction } from '../orders/use-action';
import { adjustStock, updateVariant } from './shop-api';

export function VariantCard({
  productId,
  variant,
  onChanged,
}: {
  productId: string;
  variant: ShopVariant;
  onChanged: () => void;
}) {
  const [price, setPrice] = useState('');
  const [delta, setDelta] = useState('');
  const action = useAction();
  const change = (work: () => Promise<void>) =>
    action.run(async () => {
      try {
        await work();
        setPrice('');
        setDelta('');
      } finally {
        // Lỗi "đã thay đổi" thì tải lại để thấy bản mới.
        onChanged();
      }
    });
  const validDelta = /^-?\d{1,6}$/.test(delta) && Number(delta) !== 0;
  return (
    <Card>
      <T kind="bodyBold">{variant.label}</T>
      <T kind="small" color="textSecondary">
        {vnd(variant.price)} · Còn {variant.available}
      </T>
      <Field label="Giá mới (đ)" keyboardType="number-pad" value={price} onChangeText={setPrice} />
      <Button
        label="Đổi giá"
        variant="secondary"
        disabled={!/^\d{4,9}$/.test(price)}
        loading={action.busy}
        onPress={() =>
          void change(() =>
            updateVariant(productId, variant.id, {
              version: variant.version,
              price: Number(price),
            }),
          )
        }
      />
      <Field
        label="Nhập thêm hoặc bớt (ví dụ 5 hoặc -2)"
        keyboardType="numbers-and-punctuation"
        value={delta}
        onChangeText={setDelta}
      />
      <Button
        label="Cập nhật tồn"
        variant="secondary"
        disabled={!validDelta}
        loading={action.busy}
        onPress={() => void change(() => adjustStock(productId, variant.id, Number(delta)))}
      />
      {action.error ? <T color="warning">{action.error}</T> : null}
    </Card>
  );
}
