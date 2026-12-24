// Hồ sơ mở cửa hàng: tên, giới thiệu, địa chỉ lấy hàng đã lưu, ngành hàng.
import {
  createShopApplicationSchema,
  HOME_CATEGORIES,
  HOME_CATEGORY_LABELS,
  type HomeCategory,
} from '@homecare/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { listAddresses } from '@/features/customer/address/address-api';
import { Button, Chip, ChoiceRow, Field, T } from '@/ui';
import { useResource } from '../market/use-resource';
import { useAction } from '../orders/use-action';
import { applyShop } from './shop-api';

export function ApplicationForm({ onSent }: { onSent: () => void }) {
  const addresses = useResource(listAddresses);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [addressId, setAddressId] = useState<string>();
  const [categories, setCategories] = useState<HomeCategory[]>([]);
  const action = useAction();
  const address = addressId ?? addresses.data?.find((a) => a.isDefault)?.id;
  const body = createShopApplicationSchema.safeParse({
    name,
    description,
    addressId: address,
    categories,
  });
  return (
    <View style={{ gap: 16 }}>
      <Field label="Tên shop" maxLength={60} value={name} onChangeText={setName} />
      <Field
        label="Giới thiệu (tối thiểu 10 ký tự)"
        multiline
        maxLength={500}
        value={description}
        onChangeText={setDescription}
      />
      <T kind="bodyBold">Nơi lấy hàng</T>
      {addresses.data?.map((a) => (
        <ChoiceRow
          key={a.id}
          title={a.label || a.line1}
          hint={[a.line1, a.ward, a.district, a.city].filter(Boolean).join(', ')}
          selected={address === a.id}
          onPress={() => setAddressId(a.id)}
        />
      ))}
      {addresses.data && !addresses.data.length ? (
        <Button
          label="Thêm địa chỉ"
          variant="secondary"
          onPress={() => router.push('/customer/address-book')}
        />
      ) : null}
      {addresses.error ? (
        <Button label="Tải lại địa chỉ" variant="secondary" onPress={addresses.reload} />
      ) : null}
      <T kind="bodyBold">Bán nhóm hàng nào?</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {HOME_CATEGORIES.map((c) => (
          <Chip
            key={c}
            label={HOME_CATEGORY_LABELS[c]}
            active={categories.includes(c)}
            onPress={() =>
              setCategories((list) =>
                list.includes(c) ? list.filter((x) => x !== c) : [...list, c],
              )
            }
          />
        ))}
      </View>
      {action.error ? <T color="warning">{action.error}</T> : null}
      <Button
        label="Gửi hồ sơ"
        disabled={!body.success}
        loading={action.busy}
        onPress={() =>
          void action.run(async () => {
            await applyShop(body.data!);
            onSent();
          })
        }
      />
    </View>
  );
}
