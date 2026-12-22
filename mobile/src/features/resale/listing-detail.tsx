/**
 * Chi tiết tin của người bán (spec mục 4.1, 5, 6.3 và 11).
 * Đi từ ảnh và phiếu kiểm định đến thao tác hợp lệ cho trạng thái hiện tại.
 */
import {
  publishResaleListingSchema,
  RESALE_PRICE_MIN,
  RESALE_PRICE_MAX,
  type ProfileView,
  type ResaleListing,
  type SellerInspection,
} from '@homecare/shared';
import { router } from 'expo-router';
import { ClipboardCheck, FileText, Radio, Tag } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Image, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import {
  BookingButton,
  BookingChoice,
  BookingField,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import type { ScheduleAttempt } from '@/features/customer/schedule/schedule-state';
import { api, ApiError } from '@/lib/api-client';
import { InspectionBooking } from './inspection-booking';
import { ListingForm, type ListingPhotoTools } from './listing-form';
import {
  canPublishGrade,
  categoryLabels,
  dayLabel,
  listingActions,
  paperLabel,
  publishInput,
  resaleAmount,
} from './listing-state';
import { expiryLabel, ListingStatus } from './my-listings';
import {
  getListing,
  hideListing,
  listingPhotoSource,
  publishListing,
  resaleError,
  updateListing,
} from './resale-api';
import { ResaleLoading, ResaleScreen, useResaleResource } from './resale-screen';

type Mode = 'detail' | 'inspect' | 'edit' | 'publish' | 'hide' | 'price';

const actionLabels = {
  inspect: 'Đặt kiểm định',
  edit: 'Sửa hồ sơ máy',
  publish: 'Đăng tin',
  hide: 'Ẩn tin',
};

const grades = {
  GOOD: { label: 'Đạt', tone: 'text-emerald-700' },
  FAIR: { label: 'Đạt, có lỗi ngoại hình', tone: 'text-emerald-700' },
  FAILED: { label: 'Không đạt', tone: 'text-rose-700' },
  INCONCLUSIVE: { label: 'Chưa kết luận được', tone: 'text-amber-800' },
};

// Mục 6.2: năm tiền tố mã mục trong mẫu phiếu; tên nhóm giống màn phiếu của KTV.
const groupLabels: Record<string, string> = {
  safety: 'An toàn',
  operation: 'Vận hành',
  condition: 'Tình trạng bên ngoài',
  identity: 'Nhận dạng máy',
  papers: 'Giấy tờ',
};

const loadProfile = () => api<ProfileView>('/profile');

export function ListingDetail({
  id,
  inspect,
  tools,
}: {
  id: string;
  inspect: boolean;
  tools: ListingPhotoTools;
}) {
  const load = useCallback(() => getListing(id), [id]);
  const resource = useResaleResource(load);
  const { data: listing, error, reload } = resource;
  const [mode, setMode] = useState<Mode>(inspect ? 'inspect' : 'detail');
  const attempt = useRef<ScheduleAttempt | null>(null);
  const back = () => setMode('detail');

  if (!listing) {
    return (
      <ResaleScreen title="Hồ sơ máy">
        <ResaleLoading label="Đang tải hồ sơ máy…" error={error} retry={reload} />
      </ResaleScreen>
    );
  }

  const actions = listingActions(listing);
  const canChangePrice = ['READY', 'PUBLISHED', 'HIDDEN'].includes(listing.status);
  const saved = (updated: ResaleListing) => {
    resource.setData(updated);
    back();
  };

  // Mục 5: chỉ mở biểu mẫu còn hợp lệ với trạng thái vừa tải; giữ đường thử lại lịch chưa rõ kết quả.
  if (mode === 'inspect' && (actions.includes('inspect') || attempt.current)) {
    return <InspectionBooking listing={listing} attempt={attempt} back={back} onBooked={reload} />;
  }
  if (mode === 'edit' && actions.includes('edit') && listing.status !== 'PUBLISHED') {
    return <ListingForm listing={listing} tools={tools} onSaved={saved} onBack={back} />;
  }
  if (mode === 'publish' && actions.includes('publish')) {
    return <PublishForm listing={listing} onSaved={saved} back={back} />;
  }
  if (mode === 'price' && canChangePrice) {
    return <PriceForm listing={listing} onSaved={saved} back={back} />;
  }
  if (mode === 'hide' && actions.includes('hide')) {
    return <HideForm listing={listing} onSaved={saved} back={back} />;
  }

  const [primary, ...secondary] = attempt.current
    ? ['inspect' as const, ...actions.filter((action) => action !== 'inspect')]
    : actions;
  const open = (action: Mode) =>
    setMode(action === 'edit' && listing.status === 'PUBLISHED' ? 'price' : action);
  const label = (action: keyof typeof actionLabels) => {
    if (action === 'edit' && listing.status === 'PUBLISHED') return 'Sửa giá bán';
    if (action === 'publish' && listing.publishedAt) return 'Hiện tin';
    if (action === 'inspect' && attempt.current) return 'Thử xác nhận lại';
    return actionLabels[action];
  };
  const bookingId = listing.inspection?.bookingId;
  return (
    <ResaleScreen
      title="Hồ sơ máy"
      footer={
        primary ? (
          <BookingButton label={label(primary)} onPress={() => open(primary)} />
        ) : bookingId ? (
          <BookingButton
            label="Xem lịch kiểm định"
            onPress={() =>
              router.navigate({
                pathname: '/customer/schedule',
                params: { bookingId },
              })
            }
          />
        ) : undefined
      }
    >
      <ListingOverview listing={listing} />
      {listing.inspection?.underDispute && (
        <BookingNotice message="Khiếu nại về phiếu kiểm định đang được xử lý. Tin tạm treo cho tới khi có kết quả." />
      )}
      <InspectionReport inspection={listing.inspection} />
      <BookingPanel title="Thông tin máy và giấy tờ" icon={FileText}>
        <Text className="text-sm text-slate-700">
          Loại máy · {categoryLabels[listing.category]}
        </Text>
        <Text className="text-sm text-slate-700">
          Năm mua · {listing.purchaseYear ?? 'Chưa cung cấp'} · {paperLabel(false)}
        </Text>
        <Text className="text-sm text-slate-700">
          Bảo hành ·{' '}
          {listing.warrantyUntil ? 'đến ' + dayLabel(listing.warrantyUntil) : 'Chưa cung cấp'} ·{' '}
          {paperLabel(listing.warrantyVerified)}
        </Text>
        <Text className="text-sm text-slate-700">
          Hóa đơn · {listing.hasInvoice ? 'Có' : 'Không'} · {paperLabel(listing.invoiceVerified)}
        </Text>
      </BookingPanel>
      {secondary.map((action) => (
        <BookingButton
          key={action}
          label={label(action)}
          variant="secondary"
          onPress={() => open(action)}
        />
      ))}
      {canChangePrice && listing.status !== 'PUBLISHED' && (
        <BookingButton label="Sửa giá bán" variant="secondary" onPress={() => setMode('price')} />
      )}
      {listing.status === 'PUBLISHED' && (
        <Text className="text-sm text-slate-500">
          HomeCare kiểm định máy và kết nối hai bên. Hai bên tự hẹn và tự trả tiền. Hãy chạy thử máy
          trước khi trả tiền.
        </Text>
      )}
    </ResaleScreen>
  );
}

function ListingOverview({ listing }: { listing: ResaleListing }) {
  const { width } = useWindowDimensions();
  return (
    <View className="gap-3 overflow-hidden rounded-3xl border border-slate-200 bg-white p-4">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={listing.photos.length > 1}
        contentContainerClassName="gap-2"
      >
        {listing.photos.map((id, index) => (
          <Image
            key={id}
            source={listingPhotoSource(listing.id, id)}
            accessibilityLabel={'Ảnh máy ' + (index + 1)}
            style={{ width: Math.max(120, Math.min(width - 66, 600)) }}
            className="aspect-video rounded-2xl bg-slate-100"
          />
        ))}
      </ScrollView>
      <Text className="text-xl font-bold text-slate-950">
        {listing.brand} {listing.model}
      </Text>
      <Text className="text-lg font-bold text-slate-950">
        {listing.askingPrice === null ? 'Chưa đặt giá' : resaleAmount(listing.askingPrice)}
      </Text>
      <ListingStatus listing={listing} />
    </View>
  );
}

function InspectionReport({ inspection }: { inspection: SellerInspection | null }) {
  const [expanded, setExpanded] = useState<string[]>([]);
  if (!inspection?.grade) {
    return (
      <BookingPanel title="Phiếu kiểm định" icon={ClipboardCheck}>
        <Text className="text-sm text-slate-500">Chưa có kết luận kiểm định.</Text>
      </BookingPanel>
    );
  }

  // Mục 11: đưa các mục có lỗi hoặc chưa kiểm lên đầu, gom các mục đạt vào nhóm thu gọn.
  const issues = inspection.items.filter((item) => item.answer !== 'OK');
  const passed = new Map<string, SellerInspection['items']>();
  for (const item of inspection.items) {
    if (item.answer !== 'OK') continue;
    const group = groupLabels[item.code.split('.')[0] ?? ''] ?? 'Mục khác';
    const items = passed.get(group) ?? [];
    items.push(item);
    passed.set(group, items);
  }

  return (
    <BookingPanel title="Phiếu kiểm định" icon={ClipboardCheck}>
      <Text className={'text-base font-bold ' + grades[inspection.grade].tone}>
        {grades[inspection.grade].label}
      </Text>
      {/* Mục 4.1: máy không đạt thì nói rõ việc cần làm; hạn phiếu chỉ có nghĩa với máy đăng được. */}
      {!canPublishGrade(inspection.grade) && (
        <Text className="text-sm text-slate-600">
          Máy chưa được đăng bán. Bạn có thể sửa máy rồi đặt kiểm định lại.
        </Text>
      )}
      {canPublishGrade(inspection.grade) && inspection.expiresAt && (
        <Text className="text-sm text-slate-600">{expiryLabel(inspection.expiresAt)}</Text>
      )}
      {issues.map((item) => (
        <View
          key={item.code}
          className={
            'gap-1 rounded-2xl p-3 ' + (item.answer === 'DEFECT' ? 'bg-rose-50' : 'bg-amber-50')
          }
        >
          <Text className="font-semibold text-slate-950">
            {item.label} · {item.answer === 'DEFECT' ? 'Có lỗi' : 'Chưa kiểm được'}
          </Text>
          {item.note && <Text className="text-sm text-slate-700">{item.note}</Text>}
        </View>
      ))}
      {[...passed].map(([group, items]) => {
        const open = expanded.includes(group);
        return (
          <View key={group} className="gap-2">
            <BookingButton
              label={(open ? 'Thu gọn ' : 'Xem ') + group + ' · ' + items.length + ' mục đạt'}
              variant="secondary"
              onPress={() =>
                setExpanded((current) =>
                  open ? current.filter((value) => value !== group) : [...current, group],
                )
              }
            />
            {open &&
              items.map((item) => (
                <Text key={item.code} className="text-sm text-slate-700">
                  {item.label}
                  {item.note ? ' · ' + item.note : ''}
                </Text>
              ))}
          </View>
        );
      })}
    </BookingPanel>
  );
}

type DetailFormProps = {
  listing: ResaleListing;
  back: () => void;
  onSaved: (listing: ResaleListing) => void;
};

function useListingSave(onSaved: DetailFormProps['onSaved']) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; phoneRequired: boolean }>();
  const sending = useRef(false);
  async function send(request: () => Promise<ResaleListing>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      onSaved(await request());
    } catch (cause) {
      setError({
        message: resaleError(cause),
        phoneRequired: cause instanceof ApiError && cause.code === 'RESALE_PHONE_REQUIRED',
      });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return { busy, error, send, clearError: () => setError(undefined) };
}

function PublishForm({ listing, back, onSaved }: DetailFormProps) {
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

function PriceForm({ listing, back, onSaved }: DetailFormProps) {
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

function HideForm({ listing, back, onSaved }: DetailFormProps) {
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
