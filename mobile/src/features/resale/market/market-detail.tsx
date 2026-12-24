/**
 * Chi tiết tin cho người mua (spec mục 4.2, 4.3, 6.4, 6.5).
 * Thứ tự khối: ảnh → giá, tên, nơi bán, người bán → phiếu kiểm định → máy và giấy tờ → lời nhắc an toàn.
 */
import type { ResaleMarketDetail } from '@homecare/shared';
import { router } from 'expo-router';
import { PackageX } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { BookingButton, BookingPanel } from '@/features/customer/booking/booking-controls';
import { OfferForm } from '../chat/offer-form';
import { QuickMessage } from '../chat/quick-message';
import { InspectionReport, ListingFacts } from '../inspection-report';
import { resaleAmount } from '../listing-state';
import { getMarketListing, listingPhotoSource } from '../resale-api';
import { ResaleLoading, ResaleScreen, useResaleResource } from '../resale-screen';
import { CallBar } from './call-bar';
import { marketError, marketGradeLabels, placeLabel, postedLabel } from './market-state';

export function MarketDetail({ id }: { id: string }) {
  // Tin không còn hiện là một kết quả (null), tách khỏi lỗi mạng để không mời "Thử lại" vô ích.
  const load = useCallback(
    () =>
      getMarketListing(id).catch((cause: unknown) => {
        if (marketError(cause).kind === 'gone') return null;
        throw cause;
      }),
    [id],
  );
  const { data: listing, error, reload } = useResaleResource(load);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/customer/resale'));

  return (
    <ResaleScreen
      title="Chi tiết tin"
      back={back}
      footer={listing && <CallBar listing={listing} />}
    >
      {listing === null ? (
        <BookingPanel title="Tin đã ẩn" icon={PackageX}>
          <Text className="text-sm text-slate-500">Tin này không còn hiện nữa</Text>
          <BookingButton
            label="Về trang đồ cũ"
            onPress={() => router.dismissTo('/customer/resale')}
          />
        </BookingPanel>
      ) : !listing ? (
        <ResaleLoading label="Đang tải tin…" error={error} retry={reload} />
      ) : (
        <ListingBody listing={listing} />
      )}
    </ResaleScreen>
  );
}

function ListingBody({ listing }: { listing: ResaleMarketDetail }) {
  const { width } = useWindowDimensions();
  // Bề ngang ảnh trừ lề 16 hai bên; giới hạn để bản web không phóng quá lớn.
  const photoWidth = Math.max(120, Math.min(width - 32, 600));
  const place = placeLabel(listing);
  const { report } = listing;
  const [offering, setOffering] = useState(false);

  return (
    <>
      <ScrollView
        horizontal
        snapToInterval={photoWidth + 8}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={listing.photos.length > 1}
        contentContainerClassName="gap-2"
      >
        {listing.photos.map((photo, index) => (
          <AuthImage
            key={photo}
            source={listingPhotoSource(listing.id, photo)}
            accessibilityLabel={'Ảnh máy ' + (index + 1) + ' trên ' + listing.photos.length}
            style={{ width: photoWidth }}
            className="aspect-[4/3] rounded-3xl bg-slate-100"
          />
        ))}
      </ScrollView>
      <View className="gap-2 rounded-3xl border border-slate-200 bg-white p-4">
        <Text className="text-2xl font-bold text-slate-950">
          {resaleAmount(listing.askingPrice)}
        </Text>
        <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
          {listing.brand} {listing.model}
        </Text>
        <View className="self-start rounded-full bg-emerald-50 px-3 py-1">
          <Text className="text-xs font-bold text-emerald-700">
            {listing.grade ? marketGradeLabels[listing.grade] : 'Người bán tự khai'}
          </Text>
        </View>
        {!!place && <Text className="text-sm text-slate-500">{place}</Text>}
        <Text className="text-sm text-slate-500">
          Thời gian đăng · {postedLabel(listing.publishedAt)}
        </Text>
        <Text className="text-sm text-slate-700">Người bán · {listing.seller.name}</Text>
      </View>
      {/* Mục 4.2: nhắn nhanh và trả giá; tin của mình thì không có. */}
      {!listing.isMine && (
        <>
          <QuickMessage listingId={listing.id} />
          {offering ? (
            <OfferForm
              listingId={listing.id}
              askingPrice={listing.askingPrice}
              onSent={(threadId) => {
                setOffering(false);
                router.push({
                  pathname: '/customer/resale/chat/[id]',
                  params: { id: threadId },
                });
              }}
              onCancel={() => setOffering(false)}
            />
          ) : (
            <BookingButton label="Trả giá" variant="secondary" onPress={() => setOffering(true)} />
          )}
        </>
      )}
      {report && (
        <>
          <InspectionReport
            inspection={{ grade: listing.grade!, expiresAt: report.expiresAt, items: report.items }}
            repaired={report.repaired}
          />
          <View className="gap-1 rounded-3xl border border-slate-200 bg-white p-4">
            <Text className="text-sm text-slate-700">
              Ngày kiểm ·{' '}
              {new Date(report.inspectedAt).toLocaleDateString('vi-VN', {
                timeZone: 'Asia/Ho_Chi_Minh',
              })}
            </Text>
            {!!report.serialTail && (
              <Text className="text-sm text-slate-700">
                Serial kết thúc bằng {report.serialTail}
              </Text>
            )}
          </View>
        </>
      )}
      <ListingFacts listing={listing} />
      <Text className="text-sm text-slate-500">
        HomeCare kiểm định máy và kết nối hai bên. Hai bên tự hẹn và tự trả tiền. Hãy chạy thử máy
        trước khi trả tiền.
      </Text>
      <View className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-3">
        <Text className="text-sm font-bold text-amber-800">Đừng chuyển tiền trước khi xem máy</Text>
      </View>
      {/* Mục 6.6: ai đã đăng nhập cũng báo được, trừ tin của chính mình. */}
      {!listing.isMine && (
        <BookingButton
          label="Báo cáo tin"
          variant="secondary"
          onPress={() =>
            router.push({ pathname: '/customer/resale/report/[id]', params: { id: listing.id } })
          }
        />
      )}
    </>
  );
}
