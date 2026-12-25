/**
 * Route chi tiết và thao tác của người bán (spec mục 5 và 11).
 * Thiếu mã tin thì đưa người bán về danh sách tin của mình.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { BookingButton, BookingNotice } from '@/features/customer/booking/booking-controls';
import { ListingDetail } from '@/features/resale/listing-detail';
import { ResaleScreen } from '@/features/resale/resale-screen';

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
  return <ListingDetail key={id} id={id} inspect={inspect === '1'} />;
}
