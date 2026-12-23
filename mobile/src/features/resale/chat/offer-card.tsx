/**
 * Thẻ trả giá trong dòng thời gian (spec mục 6.9). Chỉ người bán thấy Đồng ý, Từ chối và chỉ khi đang chờ.
 * Đồng ý rồi phải ghi: "Hãy hẹn gặp để xem máy. Đồng ý giá không giữ máy cho ai."
 */
import type { ResaleOffer, ResaleSide } from '@homecare/shared';
import { Text, View } from 'react-native';
import { BookingButton } from '@/features/customer/booking/booking-controls';
import { resaleAmount } from '../listing-state';
import { offerStatusLabel } from './chat-state';

const statusStyles: Record<ResaleOffer['status'], [string, string]> = {
  PENDING: ['bg-sky-50', 'text-sky-700'],
  ACCEPTED: ['bg-emerald-50', 'text-emerald-700'],
  DECLINED: ['bg-rose-50', 'text-rose-700'],
  CLOSED: ['bg-slate-100', 'text-slate-600'],
};

export function OfferCard({
  offer,
  viewer,
  busy,
  onAnswer,
}: {
  offer: ResaleOffer;
  viewer: ResaleSide;
  busy: boolean;
  onAnswer: (accepted: boolean) => void;
}) {
  const [background, foreground] = statusStyles[offer.status];

  return (
    <View className="gap-2 rounded-2xl border border-slate-200 bg-white p-4">
      <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">Đề nghị giá</Text>
      <Text className="text-xl font-bold text-slate-950">{resaleAmount(offer.amount)}</Text>
      <Text className="text-sm text-slate-500">Giá đăng {resaleAmount(offer.listingPrice)}</Text>
      {!!offer.message && <Text className="text-sm text-slate-700">{offer.message}</Text>}
      <View className={'self-start rounded-full px-3 py-1 ' + background}>
        <Text className={'text-xs font-bold ' + foreground}>
          {offerStatusLabel(offer.status, viewer)}
        </Text>
      </View>
      {offer.status === 'ACCEPTED' && (
        <Text className="text-sm text-slate-700">
          Hãy hẹn gặp để xem máy. Đồng ý giá không giữ máy cho ai.
        </Text>
      )}
      {viewer === 'SELLER' && offer.status === 'PENDING' && (
        <View className="flex-row gap-2">
          <View className="flex-1">
            <BookingButton label="Đồng ý" busy={busy} onPress={() => onAnswer(true)} />
          </View>
          <View className="flex-1">
            <BookingButton
              label="Từ chối"
              variant="secondary"
              disabled={busy}
              onPress={() => onAnswer(false)}
            />
          </View>
        </View>
      )}
    </View>
  );
}
