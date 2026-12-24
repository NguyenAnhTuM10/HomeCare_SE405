/**
 * Route tạo hồ sơ máy của người bán (spec mục 4.1).
 * Lưu xong thì mở ngay bước đặt lịch kiểm định.
 */
import { router } from 'expo-router';
import { ListingForm } from '@/features/resale/listing-form';

export default function NewResaleListing() {
  return (
    <ListingForm
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/customer/resale/mine'))}
      onSaved={(listing) =>
        router.replace({
          pathname: '/customer/resale/[id]',
          params: { id: listing.id, inspect: '1' },
        })
      }
    />
  );
}
