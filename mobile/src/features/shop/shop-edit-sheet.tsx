// Sheet sửa gian hàng: tên, giới thiệu, logo, ảnh bìa.
import type { Shop } from '@homecare/shared';
import { useState } from 'react';

import { PhotoInput, type LocalPhoto } from '@/components/PhotoInput';
import { Button, Field, Sheet, T } from '@/ui';
import { useAction } from '../orders/use-action';
import { updateShop, uploadShopPhoto } from './shop-api';

export function ShopEditSheet({
  open,
  shop,
  onClose,
  onSaved,
}: {
  open: boolean;
  shop: Shop;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Sheet open={open} title="Sửa gian hàng" onClose={onClose}>
      {open ? <Form shop={shop} onSaved={onSaved} /> : null}
    </Sheet>
  );
}

function Form({ shop, onSaved }: { shop: Shop; onSaved: () => void }) {
  const [name, setName] = useState(shop.name);
  const [description, setDescription] = useState(shop.description);
  const [logo, setLogo] = useState<LocalPhoto[]>([]);
  const [cover, setCover] = useState<LocalPhoto[]>([]);
  const action = useAction();
  const save = () =>
    action.run(async () => {
      await updateShop({
        name: name.trim(),
        description: description.trim(),
        // Không chọn ảnh mới thì giữ ảnh cũ.
        ...(logo[0] ? { logoKey: await uploadShopPhoto(logo[0].uri) } : {}),
        ...(cover[0] ? { coverKey: await uploadShopPhoto(cover[0].uri) } : {}),
      });
      onSaved();
    });
  return (
    <>
      <Field label="Tên shop" maxLength={60} value={name} onChangeText={setName} />
      <Field
        label="Giới thiệu"
        multiline
        maxLength={500}
        value={description}
        onChangeText={setDescription}
      />
      <T kind="bodyBold">Logo mới</T>
      <PhotoInput photos={logo} onChange={setLogo} max={1} />
      <T kind="bodyBold">Ảnh bìa mới</T>
      <PhotoInput photos={cover} onChange={setCover} max={1} />
      {action.error ? <T color="warning">{action.error}</T> : null}
      <Button
        label="Lưu"
        disabled={name.trim().length < 3}
        loading={action.busy}
        onPress={() => void save()}
      />
    </>
  );
}
