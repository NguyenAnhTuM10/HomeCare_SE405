/**
 * Chi tiết tin của người bán (spec mục 4.1, 5, 6.3 và 11).
 * Đi từ ảnh và phiếu kiểm định đến thao tác hợp lệ cho trạng thái hiện tại.
 */
import type { ResaleListing } from '@homecare/shared';
import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { BookingButton, BookingNotice } from '@/features/customer/booking/booking-controls';
import type { ScheduleAttempt } from '@/features/customer/schedule/schedule-state';
import { InspectionBooking } from './inspection-booking';
import { InspectionReport, ListingFacts } from './inspection-report';
import { DescriptionForm, HideForm, PriceForm, PublishForm } from './listing-detail-forms';
import { ListingForm } from './listing-form';
import { declaredOf } from './listing-form/form-logic';
import { listingActions, progressStage, resaleAmount, selfDeclared } from './listing-state';
import { ListingStatus } from './my-listings';
import { ListingProgress } from './progress-bar';
import { getListing, listingPhotoSource } from './resale-api';
import { ResaleLoading, ResaleScreen, useResaleResource } from './resale-screen';

type Mode = 'detail' | 'inspect' | 'edit' | 'publish' | 'hide' | 'price' | 'describe';

const actionLabels = {
  inspect: 'Đặt kiểm định',
  edit: 'Sửa hồ sơ máy',
  publish: 'Đăng tin',
  hide: 'Ẩn tin',
};

export function ListingDetail({ id, inspect }: { id: string; inspect: boolean }) {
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
    return <ListingForm listing={listing} onSaved={saved} onBack={back} />;
  }
  if (mode === 'describe' && listing.status === 'PUBLISHED') {
    return <DescriptionForm listing={listing} onSaved={saved} back={back} />;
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
      {!selfDeclared(listing) && <ListingProgress current={progressStage(listing)} />}
      <ListingOverview listing={listing} />
      {listing.suspended && (
        <BookingNotice message="HomeCare đang tạm treo tin này để xem xét. Người mua chưa thấy tin. Bạn có thể liên hệ hỗ trợ để biết thêm." />
      )}
      {listing.inspection?.underDispute && (
        <BookingNotice message="Khiếu nại về phiếu kiểm định đang được xử lý. Tin tạm treo cho tới khi có kết quả." />
      )}
      {selfDeclared(listing) ? (
        <BookingNotice message="Nhóm hàng này bạn tự khai tình trạng, không cần kiểm định." />
      ) : (
        <InspectionReport
          inspection={listing.inspection}
          repaired={listing.inspection?.repair ?? null}
        />
      )}
      <ListingFacts listing={listing} />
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
        <BookingButton label="Sửa mô tả" variant="secondary" onPress={() => setMode('describe')} />
      )}
      {listing.status === 'PUBLISHED' && (
        <Text className="text-sm text-slate-500">
          Người mua trả tiền trong app. HomeCare giữ tiền và chuyển vào Ví của bạn khi họ nhận đúng
          món.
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
          <AuthImage
            key={id}
            source={listingPhotoSource(listing.id, id)}
            accessibilityLabel={'Ảnh máy ' + (index + 1)}
            style={{ width: Math.max(120, Math.min(width - 66, 600)) }}
            className="aspect-video rounded-2xl bg-slate-100"
          />
        ))}
      </ScrollView>
      <Text className="text-xl font-bold text-slate-950">
        {declaredOf(listing).title ?? `${listing.brand} ${listing.model}`}
      </Text>
      <Text className="text-lg font-bold text-slate-950">
        {listing.askingPrice === null ? 'Chưa đặt giá' : resaleAmount(listing.askingPrice)}
      </Text>
      <ListingStatus listing={listing} />
    </View>
  );
}
