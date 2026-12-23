/**
 * Khối "Sửa trong lượt kiểm định" trên màn phiếu của KTV (spec resale mục 4.1, 6.2, 11).
 */
import type { Onsite } from '@homecare/shared';
import { Pressable, Text, View } from 'react-native';
import { clockLabel, useQuoteCountdown } from '../../resale/quote-countdown';
import { Proposal } from '../jobs/onsite-panel';
import type { RepairStep } from './repair-step';

/**
 * Yêu cầu theo từng bước:
 * - `offer`: nút chính "Báo giá sửa" mở biểu mẫu báo giá dùng chung của `onsite-panel.tsx` với hạng mục đúng `category`;
 *   nút phụ "Không sửa được tại chỗ" gọi `onSkip`. Nói rõ chỉ được báo giá một lần.
 * - `waiting`: "Đang chờ người bán duyệt", số tiền và đồng hồ `useQuoteCountdown`. Về 0 thì ghi "Đã hết thời gian duyệt",
 *   chờ server xác nhận chứ không tự đổi bước.
 * - `declined`: "Người bán không duyệt sửa hoặc đã quá 15 phút. Chỉ thu phí kiểm định."
 * - `recheck`: "Người bán đã duyệt. Sửa xong thì kiểm lại các mục an toàn và vận hành." Biểu mẫu ở `RecheckForm`.
 * - `report`, `done`: không hiện gì.
 */
export function RepairPanel({
  bookingId,
  category,
  step,
  quote,
  disabled,
  onSent,
  onSkip,
}: {
  bookingId: string;
  category: 'WASHER' | 'FRIDGE';
  step: RepairStep;
  quote: Onsite['quote'];
  disabled: boolean;
  onSent: () => void;
  onSkip: () => void;
}) {
  const remaining = useQuoteCountdown(step === 'waiting' ? quote?.expiresInSec : undefined);
  if (step === 'report' || step === 'done') return null;

  return (
    <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
      <Text accessibilityRole="header" className="text-lg font-bold text-slate-950">
        Sửa trong lượt kiểm định
      </Text>
      {step === 'offer' ? (
        <>
          <Text className="text-sm text-slate-600">
            Mỗi lượt kiểm định chỉ được báo giá một lần.
          </Text>
          <Proposal
            id={bookingId}
            category={category}
            secondary={false}
            disabled={disabled}
            sent={onSent}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Không sửa được tại chỗ"
            disabled={disabled}
            onPress={onSkip}
            className="min-h-11 items-center justify-center rounded-xl border border-sky-300 px-3"
          >
            <Text className="text-center font-bold text-sky-700">Không sửa được tại chỗ</Text>
          </Pressable>
        </>
      ) : null}
      {step === 'waiting' && quote ? (
        <>
          <Text className="font-semibold text-sky-900">
            Đang chờ người bán duyệt · {quote.amount.toLocaleString('vi-VN')} đ
          </Text>
          {/* §6.2: đồng hồ chỉ hiển thị; bước kế tiếp do server xác nhận. */}
          {remaining !== null ? (
            <Text className="text-sm text-slate-600">
              {remaining > 0 ? clockLabel(remaining) : 'Đã hết thời gian duyệt'}
            </Text>
          ) : null}
        </>
      ) : null}
      {step === 'declined' ? (
        <Text className="text-sm text-slate-600">
          Người bán không duyệt sửa hoặc đã quá 15 phút. Chỉ thu phí kiểm định.
        </Text>
      ) : null}
      {step === 'recheck' ? (
        <Text className="text-sm text-slate-600">
          Người bán đã duyệt. Sửa xong thì kiểm lại các mục an toàn và vận hành.
        </Text>
      ) : null}
    </View>
  );
}
