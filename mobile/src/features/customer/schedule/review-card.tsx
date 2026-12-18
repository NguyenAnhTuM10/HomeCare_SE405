import type { BookingDetail } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { Star } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { ApiError } from '@/lib/api-client';
import { reviewBooking } from './schedule-api';

type Props = {
  id: string;
  name: string;
  review: BookingDetail['review'];
  reload: () => Promise<void>;
};
export function ReviewCard({ id, name, review, reload }: Props) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<BookingDetail['review']>();
  const result = review ?? saved;
  async function submit() {
    if (!stars || busy || result) return;
    setBusy(true);
    setError('');
    try {
      setSaved(await reviewBooking(id, { stars, comment: comment.trim() }, randomUUID()));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) await reload();
      else
        setError(e instanceof ApiError ? e.message : 'Không thể gửi đánh giá. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
      <View>
        <Text className="text-lg font-bold text-slate-950">
          {result ? 'Đánh giá của bạn' : 'Đánh giá kỹ thuật viên'}
        </Text>
        <Text className="text-slate-600">{name}</Text>
      </View>
      <View className="flex-row justify-center gap-2">
        {[1, 2, 3, 4, 5].map((n) => {
          const filled = n <= (result?.stars ?? stars);
          return (
            <Pressable
              key={n}
              accessibilityRole="radio"
              accessibilityLabel={n + ' sao'}
              accessibilityState={{
                checked: n === (result?.stars ?? stars),
                disabled: busy || !!result,
              }}
              disabled={busy || !!result}
              onPress={() => setStars(n)}
              className="h-11 w-11 items-center justify-center"
            >
              <Star
                size={32}
                color={filled ? '#d97706' : '#94a3b8'}
                fill={filled ? '#fbbf24' : 'transparent'}
              />
            </Pressable>
          );
        })}
      </View>
      {result ? (
        <Text className="text-slate-700">{result.comment || 'Cảm ơn bạn đã đánh giá!'}</Text>
      ) : (
        <>
          <TextInput
            multiline
            maxLength={500}
            editable={!busy}
            value={comment}
            onChangeText={setComment}
            accessibilityLabel="Nhận xét"
            placeholder="Chia sẻ trải nghiệm của bạn (không bắt buộc)"
            textAlignVertical="top"
            className="min-h-24 rounded-xl border border-slate-200 p-3 text-slate-900"
          />
          <Text className="text-sm text-slate-500">Mỗi lịch chỉ được đánh giá một lần.</Text>
          {!!error && (
            <Text accessibilityRole="alert" className="text-rose-700">
              {error}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={!stars || busy}
            onPress={() => void submit()}
            className={`min-h-12 items-center justify-center rounded-xl bg-indigo-600 ${!stars || busy ? 'opacity-50' : ''}`}
          >
            <Text className="font-semibold text-white">{busy ? 'Đang gửi…' : 'Gửi đánh giá'}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}
