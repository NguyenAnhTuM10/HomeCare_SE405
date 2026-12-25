/**
 * Biểu mẫu tạo và sửa hồ sơ máy 3 bước: Ảnh, Thông tin, Xem lại (spec mục 4.1, 5, 6.3).
 * Chỉ ghép màn và nút cố định ở đáy; trạng thái và cách gửi nằm ở `useListingForm`.
 */
import { RESALE_PHOTOS_MIN, type ResaleListing } from '@homecare/shared';
import type { ComponentType } from 'react';
import { Text } from 'react-native';
import { BookingButton, BookingNotice } from '@/features/customer/booking/booking-controls';
import { selfDeclared } from '../listing-state';
import { ListingProgress } from '../progress-bar';
import { ResaleScreen } from '../resale-screen';
import { InfoStep } from './info-step';
import { PhotoStep } from './photo-step';
import { ReviewStep } from './review-step';
import { useListingForm } from './use-listing-form';

/** Bộ chụp và xem ảnh mà màn báo cáo tin còn nhận qua route. */
export type ListingPhotoTools = {
  Capture: ComponentType<{ title: string; close: (uri?: string) => void }>;
  Photos: ComponentType<{
    sources: { uri: string; headers?: Record<string, string> }[];
    remove?: (index: number) => void;
  }>;
  photoForm: (uri: string, name: string) => Promise<FormData>;
};

const stepNames = ['Ảnh', 'Thông tin', 'Xem lại'];

export function ListingForm({
  listing,
  onSaved,
  onBack,
}: {
  listing?: ResaleListing;
  onSaved: (listing: ResaleListing) => void;
  onBack: () => void;
}) {
  const form = useListingForm({ listing, onSaved, onBack });
  const noPhoto = form.photos.length < RESALE_PHOTOS_MIN;

  let footer;
  if (form.confirmation) {
    footer = (
      <>
        <BookingNotice message="Sửa mục này thì phải kiểm định lại" />
        <BookingButton label="Xác nhận sửa" onPress={() => void form.save(true)} />
        <BookingButton
          label="Quay lại chỉnh sửa"
          variant="secondary"
          onPress={form.cancelConfirmation}
        />
      </>
    );
  } else if (form.step < 2) {
    footer = (
      <>
        {form.step === 0 && (noPhoto || form.picking) && (
          <Text className="text-sm text-slate-600">
            {form.picking ? 'Đang xử lý ảnh…' : 'Cần ít nhất 1 ảnh'}
          </Text>
        )}
        <BookingButton
          label="Tiếp tục"
          disabled={form.step === 0 && (noPhoto || form.picking)}
          onPress={form.next}
        />
      </>
    );
  } else {
    footer = (
      <>
        {!!form.error && <BookingNotice message={form.error} error />}
        <BookingButton
          label={
            form.error
              ? 'Thử lại'
              : listing
                ? 'Lưu hồ sơ'
                : selfDeclared(form.values)
                  ? 'Lưu rồi đặt giá'
                  : 'Lưu và chọn lịch kiểm định'
          }
          busy={form.busy}
          onPress={() => void form.save()}
        />
      </>
    );
  }

  return (
    // Đổi bước thì dựng lại vùng cuộn để luôn bắt đầu từ đầu; dữ liệu nằm ở hook nên không mất.
    <ResaleScreen
      key={form.step}
      scrollRef={form.scroll}
      title={listing ? 'Sửa hồ sơ máy' : 'Tạo hồ sơ máy'}
      back={form.back}
      footer={footer}
    >
      <ListingProgress current={0} />
      <Text accessibilityRole="header" className="text-base font-bold text-slate-950">
        Bước {form.step + 1}/3 · {stepNames[form.step]}
      </Text>
      {form.step === 0 && <PhotoStep form={form} />}
      {form.step === 1 && <InfoStep form={form} isNew={!listing} />}
      {form.step === 2 && <ReviewStep form={form} listing={listing} />}
    </ResaleScreen>
  );
}
