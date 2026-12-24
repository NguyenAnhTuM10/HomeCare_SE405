/**
 * Danh sách tin của người bán từ lối vào Đồ cũ (spec mục 4.1 và 11).
 * Thẻ dẫn đến hồ sơ, lấy ảnh bìa và trạng thái từ dữ liệu server.
 */
import type { ResaleListing } from '@homecare/shared';
import { router } from 'expo-router';
import { PackageOpen } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { BookingButton, BookingPanel } from '@/features/customer/booking/booking-controls';
import { declaredOf } from './listing-form/form-logic';
import { canPublishGrade, categoryLabels, listingStatusLabel, resaleAmount } from './listing-state';
import { listListings, listingPhotoSource } from './resale-api';
import { ResaleLoading, ResaleScreen, useResaleResource } from './resale-screen';
import { goBackOr } from '@/lib/navigation';

const statusStyles = {
  DRAFT: { box: 'bg-slate-100', text: 'text-slate-700' },
  INSPECTING: { box: 'bg-sky-50', text: 'text-sky-700' },
  READY: { box: 'bg-emerald-50', text: 'text-emerald-700' },
  BLOCKED: { box: 'bg-rose-50', text: 'text-rose-700' },
  PUBLISHED: { box: 'bg-emerald-50', text: 'text-emerald-700' },
  HIDDEN: { box: 'bg-slate-100', text: 'text-slate-700' },
};

// Bo góc đặt ở View vì iOS không cắt nền của Text theo góc bo.
export function ListingStatus({ listing }: { listing: ResaleListing }) {
  const label = listingStatusLabel(listing);
  // Tin đang đăng mà bị treo hoặc hết hạn phiếu thì đổi sang màu cảnh báo.
  const warned = listing.suspended || (listing.status === 'PUBLISHED' && label !== 'Đang đăng');
  const { box, text } = warned
    ? { box: 'bg-amber-50', text: 'text-amber-800' }
    : statusStyles[listing.status];
  return (
    <View className={'self-start rounded-full px-3 py-1 ' + box}>
      <Text className={'text-xs font-bold ' + text}>{label}</Text>
    </View>
  );
}

export function expiryLabel(expiresAt: string) {
  const date = new Date(expiresAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  return Date.parse(expiresAt) <= Date.now()
    ? 'Phiếu hết hạn ngày ' + date
    : 'Phiếu có hạn đến ' + date;
}

export default function MyListings() {
  const { data, error, reload } = useResaleResource(listListings);
  const openNew = () => router.push('/customer/resale/new');

  return (
    <ResaleScreen
      title="Đồ cũ của tôi"
      back={() => goBackOr('/customer/market/selling')}
      footer={!!data?.length && <BookingButton label="Tạo hồ sơ máy" onPress={openNew} />}
    >
      {!data ? (
        <ResaleLoading label="Đang tải tin của bạn…" error={error} retry={reload} />
      ) : data.length === 0 ? (
        <BookingPanel title="Tin của tôi" icon={PackageOpen}>
          <Text className="text-sm text-slate-500">Bạn chưa có hồ sơ máy để bán.</Text>
          <BookingButton label="Tạo hồ sơ máy" onPress={openNew} />
        </BookingPanel>
      ) : (
        data.map((listing) => {
          const name = declaredOf(listing).title ?? listing.brand + ' ' + listing.model;
          const cover = listing.photos[0];
          return (
            <Pressable
              key={listing.id}
              accessibilityRole="button"
              accessibilityLabel={'Xem hồ sơ ' + name}
              onPress={() =>
                router.push({ pathname: '/customer/resale/[id]', params: { id: listing.id } })
              }
              className="overflow-hidden rounded-3xl border border-slate-200 bg-white active:opacity-80"
            >
              {cover && (
                <AuthImage
                  source={listingPhotoSource(listing.id, cover)}
                  accessibilityLabel={'Ảnh ' + name}
                  className="aspect-video w-full bg-slate-100"
                />
              )}
              <View className="gap-2 p-4">
                <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
                  {categoryLabels[listing.category]}
                </Text>
                <Text className="text-lg font-bold text-slate-950">{name}</Text>
                <ListingStatus listing={listing} />
                <Text className="font-bold text-slate-950">
                  {listing.askingPrice === null
                    ? 'Chưa đặt giá'
                    : resaleAmount(listing.askingPrice)}
                </Text>
                {canPublishGrade(listing.inspection?.grade) && listing.inspection?.expiresAt && (
                  <Text className="text-sm text-slate-500">
                    {expiryLabel(listing.inspection.expiresAt)}
                  </Text>
                )}
              </View>
            </Pressable>
          );
        })
      )}
    </ResaleScreen>
  );
}
