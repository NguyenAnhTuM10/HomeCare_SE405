/**
 * Bước 1 của form đăng đồ cũ: báo trước việc kiểm định kèm phí (lấy từ server, spec mục 6.4) và chọn ảnh.
 */
import { RESALE_INSPECTED_CATEGORIES, RESALE_PHOTOS_MAX } from '@homecare/shared';
import { Camera, ClipboardCheck } from 'lucide-react-native';
import { Text, View } from 'react-native';
import { PhotoInput } from '@/components/PhotoInput';
import {
  BookingButton,
  BookingLoading,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import { categoryLabels, inspectionFees } from '../listing-state';
import { getInspectionOptions } from '../resale-api';
import { useResaleResource } from '../resale-screen';
import { FieldError } from './field-error';
import type { ListingFormState } from './use-listing-form';

export function PhotoStep({ form }: { form: ListingFormState }) {
  const options = useResaleResource(getInspectionOptions);
  return (
    <>
      <View onLayout={form.anchor('photos')}>
        <BookingPanel title="Ảnh món đồ" icon={Camera}>
          <Text className="text-sm text-slate-600">
            {form.photos.length}/{RESALE_PHOTOS_MAX} ảnh · Ảnh đầu tiên là ảnh bìa
          </Text>
          <PhotoInput
            photos={form.photos}
            onChange={form.setPhotos}
            onBusy={form.setPicking}
            max={RESALE_PHOTOS_MAX}
            disabled={form.busy}
            cover
            captureTitle="Ảnh máy"
          />
          <FieldError message={form.errors.photos} />
        </BookingPanel>
      </View>
      <BookingPanel title="Máy giặt, tủ lạnh, máy lạnh cần kiểm định" icon={ClipboardCheck}>
        <Text className="text-sm text-slate-700">
          Kỹ thuật viên HomeCare đến kiểm máy. Máy đạt thì bạn mới đặt giá và đăng bán được. Nhóm
          khác bạn tự khai tình trạng và đăng luôn.
        </Text>
        {options.data ? (
          options.data
            .filter((option) =>
              (RESALE_INSPECTED_CATEGORIES as readonly string[]).includes(option.category),
            )
            .map((option) => (
              <View key={option.category} className="gap-1">
                <Text className="text-sm font-bold text-slate-950">
                  {categoryLabels[option.category]}
                </Text>
                {inspectionFees(option).map((fee) => (
                  <Text key={fee} className="text-sm text-slate-700">
                    {fee}
                  </Text>
                ))}
              </View>
            ))
        ) : options.error ? (
          <>
            <BookingNotice message={options.error} error />
            <BookingButton label="Thử lại" variant="secondary" onPress={options.reload} />
          </>
        ) : (
          <BookingLoading label="Đang tải phí kiểm định…" />
        )}
      </BookingPanel>
    </>
  );
}
