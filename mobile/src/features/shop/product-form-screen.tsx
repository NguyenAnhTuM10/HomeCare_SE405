// Thêm hoặc sửa sản phẩm: ảnh, nhóm, hãng, mô tả, hoa hồng kèm số tiền ví dụ, phân loại, đăng hoặc ẩn.
import {
  HOME_CATEGORIES,
  HOME_CATEGORY_LABELS,
  PLATFORM_FEE_PERCENT,
  SHOP_COMMISSION_SUGGESTED,
  SHOP_PRODUCT_PHOTOS_MAX,
  SHOP_VARIANTS_MAX,
  type MyShopProduct,
} from '@homecare/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { Minus, Plus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { PhotoInput, type LocalPhoto } from '@/components/PhotoInput';
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  LoadingState,
  Row,
  Screen,
  ScreenHeader,
  sound,
  T,
  useGoBack,
} from '@/ui';
import { vnd } from '../market/market-logic';
import { mediaSource } from '@/lib/media';
import { useLoad } from '@/lib/query';
import { useAction } from '../orders/use-action';
import {
  checkProduct,
  clampPercent,
  cutNotice,
  emptyDraft,
  productBody,
  sellerShare,
  variantError,
  variantInput,
  type ProductDraft,
  type ProductErrors,
  type VariantDraft,
} from './product-form-logic';
import {
  addVariant,
  createProduct,
  listMyProducts,
  setProductStatus,
  updateProduct,
  uploadShopPhoto,
} from './shop-api';
import { VariantCard } from './variant-card';

export default function ProductFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const back = useGoBack('/customer/market/selling/products');
  const state = useLoad(`my-product:${id ?? 'new'}`, async () => {
    if (!id) return null;
    return (await listMyProducts()).find((p) => p.id === id) ?? 'missing';
  });
  const header = <ScreenHeader title={id ? 'Sửa sản phẩm' : 'Thêm sản phẩm'} onBack={back} />;
  if (state.data === undefined || state.data === 'missing')
    return (
      <Screen header={header}>
        {state.data === 'missing' ? (
          <EmptyState mood="think" title="Không tìm thấy sản phẩm" />
        ) : state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  return (
    <Form
      key={state.data?.id ?? 'new'}
      product={state.data}
      header={header}
      reload={state.reload}
    />
  );
}

const photosOf = (p: MyShopProduct): LocalPhoto[] =>
  p.photoKeys.map((key, i) => ({ ...mediaSource(p.photoPaths[i])!, key }));

function draftOf(p: MyShopProduct): ProductDraft {
  return {
    title: p.title,
    category: p.category,
    brand: p.brand,
    model: p.model ?? '',
    description: p.description,
    commissionPercent: p.commissionPercent,
    variants: [],
  };
}

function Form({
  product,
  header,
  reload,
}: {
  product: MyShopProduct | null;
  header: React.ReactNode;
  reload: () => void;
}) {
  const [draft, setDraft] = useState(() => (product ? draftOf(product) : emptyDraft));
  const [photos, setPhotos] = useState(() => (product ? photosOf(product) : []));
  const [picking, setPicking] = useState(false);
  const [errors, setErrors] = useState<ProductErrors>({});
  const [saved, setSaved] = useState(false);
  // Mức đang lưu trên máy chủ, để chỉ gửi khi thật sự đổi và nhắc đúng khi hạ lần nữa.
  const [savedPercent, setSavedPercent] = useState(product?.commissionPercent);
  const [dirty, setDirty] = useState(false);
  const [shown, setShown] = useState(product);
  // Màn mở bằng dữ liệu nhớ tạm rồi bản của máy chủ mới về: chưa gõ gì thì lấy bản mới, đang gõ dở thì giữ nguyên.
  if (product && product !== shown && !dirty) {
    setShown(product);
    setDraft(draftOf(product));
    setPhotos(photosOf(product));
    setSavedPercent(product.commissionPercent);
  }
  const [extra, setExtra] = useState<VariantDraft>({ label: '', price: '', stock: '' });
  const action = useAction();
  const set = (patch: Partial<ProductDraft>) => {
    setSaved(false);
    setDirty(true);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const setVariant = (index: number, patch: Partial<VariantDraft>) =>
    set({ variants: draft.variants.map((v, i) => (i === index ? { ...v, ...patch } : v)) });
  const examplePrice = product
    ? Math.min(...product.variants.map((v) => v.price))
    : Number(draft.variants[0]?.price) || 500_000;
  const share = sellerShare(examplePrice, draft.commissionPercent);
  const notice = cutNotice(savedPercent, draft.commissionPercent);

  const save = () => {
    const found = checkProduct(draft, photos.length, !!product).errors;
    setErrors(found);
    if (Object.keys(found).length) return;
    void action.run(async () => {
      const keys: string[] = [];
      const uploaded: LocalPhoto[] = [];
      // Ảnh đã tải thì giữ khóa để bấm lại không tải lần nữa.
      for (const photo of photos) {
        const key = photo.key ?? (await uploadShopPhoto(photo.uri));
        keys.push(key);
        uploaded.push({ ...photo, key });
        setPhotos([...uploaded, ...photos.slice(uploaded.length)]);
      }
      if (product) {
        const { commissionPercent, ...body } = productBody(draft, keys);
        const changed = commissionPercent !== savedPercent;
        await updateProduct(product.id, changed ? { ...body, commissionPercent } : body);
        setSavedPercent(commissionPercent);
        setSaved(true);
        setDirty(false);
        reload();
      } else {
        const created = await createProduct({
          ...productBody(draft, keys),
          variants: draft.variants.map(variantInput),
        });
        sound('add');
        router.replace({
          pathname: '/customer/market/selling/product',
          params: { id: created.id },
        });
      }
    });
  };

  return (
    <Screen
      header={header}
      footer={
        <>
          {action.error ? <T color="warning">{action.error}</T> : null}
          {saved ? <T color="success">Đã lưu.</T> : null}
          <Button
            label={product ? 'Lưu thay đổi' : 'Lưu sản phẩm'}
            loading={action.busy}
            disabled={picking}
            onPress={save}
          />
        </>
      }
    >
      {product ? (
        <Card tone="backgroundElement">
          <T kind="bodyBold">
            {product.status === 'ACTIVE' ? 'Đang bán trên chợ' : 'Chưa hiện trên chợ'}
          </T>
          <Button
            label={product.status === 'ACTIVE' ? 'Ẩn sản phẩm' : 'Đăng lên chợ'}
            variant="secondary"
            loading={action.busy}
            onPress={() =>
              void action.run(async () => {
                await setProductStatus(
                  product.id,
                  product.status === 'ACTIVE' ? 'HIDDEN' : 'ACTIVE',
                );
                reload();
              })
            }
          />
        </Card>
      ) : null}
      <T kind="bodyBold">Ảnh (ảnh đầu là ảnh bìa)</T>
      <PhotoInput
        photos={photos}
        onChange={(next) => {
          setSaved(false);
          setDirty(true);
          setPhotos(next);
        }}
        onBusy={setPicking}
        max={SHOP_PRODUCT_PHOTOS_MAX}
        cover
      />
      {errors.photos ? <T color="warning">{errors.photos}</T> : null}
      <Field
        label="Tên sản phẩm"
        maxLength={120}
        value={draft.title}
        onChangeText={(title) => set({ title })}
        error={errors.title}
      />
      <T kind="bodyBold">Nhóm hàng</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {HOME_CATEGORIES.map((c) => (
          <Chip
            key={c}
            label={HOME_CATEGORY_LABELS[c]}
            active={draft.category === c}
            onPress={() => set({ category: c })}
          />
        ))}
      </View>
      {errors.category ? <T color="warning">{errors.category}</T> : null}
      <Field
        label="Hãng"
        maxLength={50}
        value={draft.brand}
        onChangeText={(brand) => set({ brand })}
        error={errors.brand}
      />
      <Field
        label="Model (không bắt buộc)"
        maxLength={100}
        value={draft.model}
        onChangeText={(model) => set({ model })}
        error={errors.model}
      />
      <Field
        label="Mô tả"
        multiline
        maxLength={3000}
        value={draft.description}
        onChangeText={(description) => set({ description })}
        error={errors.description}
      />
      <Card>
        <T kind="bodyBold">Hoa hồng cho người giới thiệu</T>
        <Row style={{ justifyContent: 'center' }}>
          <IconButton
            icon={Minus}
            label="Giảm 1%"
            onPress={() => set({ commissionPercent: clampPercent(draft.commissionPercent - 1) })}
          />
          <T kind="title">{draft.commissionPercent}%</T>
          <IconButton
            icon={Plus}
            label="Tăng 1%"
            onPress={() => set({ commissionPercent: clampPercent(draft.commissionPercent + 1) })}
          />
        </Row>
        {draft.commissionPercent !== SHOP_COMMISSION_SUGGESTED ? (
          <Button
            label={`Gợi ý ${SHOP_COMMISSION_SUGGESTED}%`}
            variant="secondary"
            onPress={() => set({ commissionPercent: SHOP_COMMISSION_SUGGESTED })}
          />
        ) : null}
        <T kind="small" color="textSecondary">
          {draft.commissionPercent
            ? `Bán món ${vnd(examplePrice)} qua người giới thiệu: họ nhận ${vnd(share.reward)}, phí HomeCare ${PLATFORM_FEE_PERCENT}% là ${vnd(share.fee)}, shop còn ${vnd(share.left)}.`
            : '0% là không cho giới thiệu sản phẩm này.'}
        </T>
        {notice ? (
          <T kind="small" color="warning">
            {notice}
          </T>
        ) : null}
      </Card>

      {product ? (
        <>
          <T kind="heading">Phân loại, giá, tồn</T>
          {product.variants.map((v) => (
            <VariantCard key={v.id} productId={product.id} variant={v} onChanged={reload} />
          ))}
          {product.variants.length < SHOP_VARIANTS_MAX ? (
            <Card>
              <T kind="bodyBold">Thêm phân loại</T>
              <VariantFields value={extra} onChange={(p) => setExtra({ ...extra, ...p })} />
              <Button
                label="Thêm phân loại"
                variant="secondary"
                disabled={!!variantError(extra)}
                loading={action.busy}
                onPress={() =>
                  void action.run(async () => {
                    await addVariant(product.id, variantInput(extra));
                    setExtra({ label: '', price: '', stock: '' });
                    reload();
                  })
                }
              />
            </Card>
          ) : null}
        </>
      ) : (
        <>
          <T kind="heading">Phân loại, giá, tồn</T>
          {draft.variants.map((v, i) => (
            <Card key={i}>
              <VariantFields value={v} onChange={(p) => setVariant(i, p)} />
              {draft.variants.length > 1 ? (
                <IconButton
                  icon={Trash2}
                  label="Bỏ phân loại này"
                  onPress={() => set({ variants: draft.variants.filter((_, x) => x !== i) })}
                />
              ) : null}
            </Card>
          ))}
          {errors.variants ? <T color="warning">{errors.variants}</T> : null}
          {draft.variants.length < SHOP_VARIANTS_MAX ? (
            <Button
              label="Thêm phân loại"
              variant="ghost"
              onPress={() =>
                set({ variants: [...draft.variants, { label: '', price: '', stock: '' }] })
              }
            />
          ) : null}
        </>
      )}
    </Screen>
  );
}

function VariantFields({
  value,
  onChange,
}: {
  value: VariantDraft;
  onChange: (patch: Partial<VariantDraft>) => void;
}) {
  return (
    <>
      <Field
        label="Tên phân loại"
        maxLength={40}
        value={value.label}
        onChangeText={(label) => onChange({ label })}
      />
      <Field
        label="Giá (đ)"
        keyboardType="number-pad"
        value={value.price}
        onChangeText={(price) => onChange({ price })}
      />
      <Field
        label="Số tồn"
        keyboardType="number-pad"
        value={value.stock}
        onChangeText={(stock) => onChange({ stock })}
      />
    </>
  );
}
