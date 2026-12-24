/**
 * Route tạo hồ sơ máy của người bán (spec mục 4.1).
 * Lưu xong thì mở ngay bước đặt lịch kiểm định.
 */
import { router } from 'expo-router';
import { ListingForm } from '@/features/resale/listing-form';
import { selfDeclared } from '@/features/resale/listing-state';

export default function NewResaleListing() {
  return (
    <ListingForm
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/customer/resale/mine'))}
      onSaved={(listing) =>
        // Nhóm tự khai không đặt kiểm định: mở thẳng hồ sơ để đăng.
        router.replace({
          pathname: '/customer/resale/[id]',
          params: selfDeclared(listing) ? { id: listing.id } : { id: listing.id, inspect: '1' },
        })
      }
    />
  );
}
