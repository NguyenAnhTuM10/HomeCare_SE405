/**
 * Route chi tiết và thao tác của người bán (spec mục 5 và 11).
 * Truyền công cụ ảnh dùng chung để biểu mẫu chỉ xử lý hồ sơ máy.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { BookingButton, BookingNotice } from '@/features/customer/booking/booking-controls';
import { ListingDetail } from '@/features/resale/listing-detail';
import { ResaleScreen } from '@/features/resale/resale-screen';
import { Photos } from '@/features/support/disputes/photos';
import { Capture } from '@/features/technician/reports/capture';
import { photoForm } from '@/features/technician/reports/report';

const tools = { Capture, Photos, photoForm };

export default function ResaleListingRoute() {
  const { id, inspect } = useLocalSearchParams<{ id: string; inspect?: string }>();
  if (!id) {
    return (
      <ResaleScreen title="Hồ sơ máy">
        <BookingNotice message="Không tìm thấy hồ sơ máy." error />
        <BookingButton
          label="Về danh sách tin"
          onPress={() => router.replace('/customer/resale/mine')}
        />
      </ResaleScreen>
    );
  }
  return <ListingDetail key={id} id={id} inspect={inspect === '1'} tools={tools} />;
}
