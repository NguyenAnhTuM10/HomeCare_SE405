/**
 * Route tạo hồ sơ máy của người bán (spec mục 4.1).
 * Ghép công cụ ảnh hiện có ở lớp điều hướng và mở bước kiểm định sau khi lưu.
 */
import { router } from 'expo-router';
import { ListingForm } from '@/features/resale/listing-form';
import { Photos } from '@/features/support/disputes/photos';
import { Capture } from '@/features/technician/reports/capture';
import { photoForm } from '@/features/technician/reports/report';

const tools = { Capture, Photos, photoForm };

export default function NewResaleListing() {
  return (
    <ListingForm
      tools={tools}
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
