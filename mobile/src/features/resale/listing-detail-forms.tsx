/**
 * Các thao tác trên một tin của người bán: đăng, sửa giá, sửa mô tả, ẩn (spec mục 4.1, 5, 6.5).
 * `ListingDetail` chọn màn hợp với trạng thái tin rồi mở một trong các form này.
 */
import {
  publishResaleListingSchema,
  RESALE_DESCRIPTION_MAX,
  RESALE_PRICE_MAX,
  RESALE_PRICE_MIN,
  type ProfileView,
} from '@homecare/shared';
import { router } from 'expo-router';
import { MessageSquareText, Radio, Tag } from 'lucide-react-native';
import { useState } from 'react';
import { Text } from 'react-native';
import {
  BookingButton,
  BookingChoice,
  BookingField,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import { api } from '@/lib/api-client';
import { publishInput, resaleAmount } from './listing-state';
import { hideListing, publishListing, updateListing } from './resale-api';
import { ResaleLoading, ResaleScreen, useResaleResource } from './resale-screen';
import { useListingSave, type DetailFormProps } from './use-listing-save';

const loadProfile = () => api<ProfileView>('/profile');

export function PublishForm({ listing, back, onSaved }: DetailFormProps) {
  const { data, error, reload, loading } = useResaleResource(loadProfile);
  const [price, setPrice] = useState(listing.askingPrice?.toString() ?? '');
  const [confirmedPhone, setConfirmedPhone] = useState<string>();
  const save = useListingSave(onSaved);
  const phone = data?.phone ?? null;
  const input = publishInput(price, phone, !!phone && phone === confirmedPhone);

  // Mục 4.1: nếu hồ sơ đổi số khi quay về, phải xác nhận lại số mới trước khi đăng.
  function openPersonalInfo() {
    setConfirmedPhone(undefined);
    save.clearError();
    router.push('/customer/personal-info');
  }

  return (
    <ResaleScreen
      title="Đăng tin"
      back={() => {
        if (!save.busy) back();
      }}
      footer={
        data && (
          <BookingButton
            label={
              save.error
                ? 'Thử đăng lại'
                : listing.publishedAt
                  ? 'Xác nhận hiện tin'
                  : 'Xác nhận đăng tin'
            }
            disabled={loading || !input || save.error?.phoneRequired}
            busy={save.busy}
            onPress={() => {
              if (!loading && input) void save.send(() => publishListing(listing.id, input));
            }}
          />
        )
      }
    >
      {!data ? (
        <ResaleLoading label="Đang tải số điện thoại…" error={error} retry={reload} />
      ) : (
        <BookingPanel title="Giá bán và liên hệ" icon={Radio}>
          <PriceField price={price} setPrice={setPrice} disabled={save.busy} />
          <Text className="text-sm font-semibold text-slate-700">
            Số điện thoại sẽ công khai trên tin
          </Text>
          <Text selectable className="font-bold text-slate-950">
            {phone || 'Chưa cập nhật'}
          </Text>
          {/* Mục 6.5: ảnh do người bán chụp, hệ thống không tự che được. */}
          <Text className="text-sm text-slate-600">
            Ảnh cũng sẽ công khai. Hãy chắc ảnh không lộ số serial hoặc đồ đạc riêng trong nhà.
          </Text>
          {(!phone || save.error?.phoneRequired) && (
            <>
              <BookingNotice message="Bạn cần thêm số điện thoại trước khi đăng tin" />
              <BookingButton
                label="Thông tin cá nhân"
                variant="secondary"
                onPress={openPersonalInfo}
              />
            </>
          )}
          <BookingChoice
            title="Máy vẫn như lúc kiểm định và chưa chuyển đi nơi khác"
            selected={!!phone && phone === confirmedPhone}
            disabled={loading || !phone || save.busy}
            onPress={() =>
              setConfirmedPhone(confirmedPhone === phone ? undefined : (phone ?? undefined))
            }
            multiple
          />
          {save.error && <BookingNotice message={save.error.message} error />}
        </BookingPanel>
      )}
    </ResaleScreen>
  );
}

function PriceField({
  price,
  setPrice,
  disabled,
}: {
  price: string;
  setPrice: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <>
      <BookingField
        label="Giá bán (đồng)"
        value={price}
        onChangeText={setPrice}
        keyboardType="number-pad"
        maxLength={8}
        editable={!disabled}
      />
      <Text className="text-sm text-slate-500">
        {/^\d+$/.test(price) ? resaleAmount(Number(price)) + ' · ' : ''}Từ{' '}
        {resaleAmount(RESALE_PRICE_MIN)} đến {resaleAmount(RESALE_PRICE_MAX)}
      </Text>
    </>
  );
}

export function PriceForm({ listing, back, onSaved }: DetailFormProps) {
  const [price, setPrice] = useState(listing.askingPrice?.toString() ?? '');
  const save = useListingSave(onSaved);
  const candidate = publishResaleListingSchema.safeParse({
    askingPrice: /^\d+$/.test(price) ? Number(price) : NaN,
  });
  return (
    <ResaleScreen
      title="Sửa giá bán"
      back={() => {
        if (!save.busy) back();
      }}
      footer={
        <BookingButton
          label={save.error ? 'Thử lại' : 'Lưu giá bán'}
          disabled={!candidate.success || candidate.data.askingPrice === listing.askingPrice}
          busy={save.busy}
          onPress={() => {
            if (candidate.success) void save.send(() => updateListing(listing.id, candidate.data));
          }}
        />
      }
    >
      <BookingPanel title="Giá bán" icon={Tag}>
        <PriceField price={price} setPrice={setPrice} disabled={save.busy} />
        {save.error && <BookingNotice message={save.error.message} error />}
      </BookingPanel>
    </ResaleScreen>
  );
}

export function HideForm({ listing, back, onSaved }: DetailFormProps) {
  const [reason, setReason] = useState<'SOLD' | 'PAUSED'>('PAUSED');
  const save = useListingSave(onSaved);
  return (
    <ResaleScreen
      title="Ẩn tin"
      back={() => {
        if (!save.busy) back();
      }}
      footer={
        <BookingButton
          label={save.error ? 'Thử lại' : 'Xác nhận ẩn tin'}
          busy={save.busy}
          onPress={() => void save.send(() => hideListing(listing.id, { reason }))}
        />
      }
    >
      <BookingPanel title="Lý do ẩn tin" icon={Tag}>
        <BookingChoice
          title="Tạm ẩn"
          selected={reason === 'PAUSED'}
          disabled={save.busy}
          onPress={() => setReason('PAUSED')}
        />
        <BookingChoice
          title="Đã bán"
          selected={reason === 'SOLD'}
          disabled={save.busy}
          onPress={() => setReason('SOLD')}
        />
        {save.error && <BookingNotice message={save.error.message} error />}
      </BookingPanel>
    </ResaleScreen>
  );
}

// Mục 5: tin đang đăng vẫn sửa được mô tả, phiếu kiểm định và nhãn đối chiếu giữ nguyên.
export function DescriptionForm({ listing, back, onSaved }: DetailFormProps) {
  const [text, setText] = useState(listing.description ?? '');
  const save = useListingSave(onSaved);
  const next = text.trim() || null;
  const unchanged = next === listing.description;
  return (
    <ResaleScreen
      title="Sửa mô tả"
      back={() => {
        if (!save.busy) back();
      }}
      footer={
        <>
          {unchanged && <Text className="text-sm text-slate-600">Mô tả chưa thay đổi.</Text>}
          <BookingButton
            label={save.error ? 'Thử lại' : 'Lưu mô tả'}
            disabled={unchanged}
            busy={save.busy}
            onPress={() => void save.send(() => updateListing(listing.id, { description: next }))}
          />
        </>
      }
    >
      <BookingPanel title="Mô tả" icon={MessageSquareText}>
        <BookingField
          label="Mô tả (không bắt buộc)"
          placeholder="Tình trạng, lý do bán, phụ kiện kèm theo"
          value={text}
          onChangeText={setText}
          multiline
          style={{ minHeight: 112, textAlignVertical: 'top' }}
          maxLength={RESALE_DESCRIPTION_MAX}
          editable={!save.busy}
        />
        <Text className="text-xs text-slate-600">
          {text.length}/{RESALE_DESCRIPTION_MAX} ký tự · Số điện thoại sẽ được ẩn với người mua
        </Text>
        {save.error && <BookingNotice message={save.error.message} error />}
      </BookingPanel>
    </ResaleScreen>
  );
}
