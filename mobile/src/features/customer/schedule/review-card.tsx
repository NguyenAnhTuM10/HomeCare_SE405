import { customerReviewChecklist, reviewDetailsSchema, type BookingDetail } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { Star } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { ApiError } from '@/lib/api-client';
import { reviewBooking } from './schedule-api';

const criteria = [
  ['punctuality', 'Đúng giờ'],
  ['quality', 'Chất lượng'],
  ['attitude', 'Thái độ'],
] as const;
type Props = {
  id: string;
  name: string;
  review: BookingDetail['review'];
  reload: () => Promise<void>;
};
export function ReviewCard({ id, name, review, reload }: Props) {
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [scores, setScores] = useState<Record<string, number>>({});
  const details = reviewDetailsSchema.safeParse({ ...scores, checklist: answers });
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<BookingDetail['review']>();
  const result = review ?? saved;
  async function submit() {
    if (!stars || !details.success || busy || result) return;
    setBusy(true);
    setError('');
    try {
      setSaved(
        await reviewBooking(
          id,
          { stars, details: details.data, comment: comment.trim() },
          randomUUID(),
        ),
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) await reload();
      else
        setError(e instanceof ApiError ? e.message : 'Không thể gửi đánh giá. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }
  const disabled = busy || !!result;
  const incomplete = !stars || !details.success || busy;
  function rating(label: string, value: number, onChange: (score: number) => void) {
    return (
      <View key={label}>
        <Text className="font-semibold text-slate-800">{label}</Text>
        <View className="flex-row justify-center gap-2">
          {[1, 2, 3, 4, 5].map((n) => {
            const filled = n <= value;
            return (
              <Pressable
                key={n}
                accessibilityRole="radio"
                accessibilityLabel={label + ', ' + n + ' sao'}
                accessibilityState={{ checked: n === value, disabled }}
                disabled={disabled}
                onPress={() => onChange(n)}
                className="h-11 w-11 items-center justify-center"
              >
                <Star
                  size={28}
                  color={filled ? '#d97706' : '#94a3b8'}
                  fill={filled ? '#fbbf24' : 'transparent'}
                />
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  return (
    <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
      <View>
        <Text className="text-lg font-bold text-slate-950">
          {result ? 'Đánh giá của bạn' : 'Nghiệm thu và đánh giá'}
        </Text>
        <Text className="text-slate-600">{name}</Text>
      </View>
      {!result && (
        <Text className="text-slate-600">
          Chọn Đạt hoặc Không đạt cho từng mục. Chấm sao chung và từng tiêu chí. Gửi đánh giá không
          tự giải ngân.
        </Text>
      )}
      {(!result || result.details) &&
        customerReviewChecklist.map(({ id: item, label }) => {
          const answer = result?.details?.checklist[item] ?? answers[item];
          return (
            <View key={item} className="gap-2">
              <Text className="font-medium text-slate-900">{label}</Text>
              <View className="flex-row gap-2">
                {[true, false].map((pass) => {
                  const checked = answer === pass;
                  const title = pass ? 'Đạt' : 'Không đạt';
                  return (
                    <Pressable
                      key={title}
                      accessibilityRole="radio"
                      accessibilityLabel={label + ', ' + title}
                      accessibilityState={{ checked, disabled }}
                      disabled={disabled}
                      onPress={() => setAnswers((prev) => ({ ...prev, [item]: pass }))}
                      className={
                        'min-h-11 flex-1 items-center justify-center rounded-xl ' +
                        (checked ? (pass ? 'bg-emerald-700' : 'bg-rose-700') : 'bg-slate-100')
                      }
                    >
                      <Text className={checked ? 'font-semibold text-white' : 'text-slate-700'}>
                        {checked ? '✓ ' : ''}
                        {title}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        })}
      {rating('Đánh giá chung', result?.stars ?? stars, setStars)}
      {(!result || result.details) &&
        criteria.map(([key, label]) =>
          rating(label, result?.details?.[key] ?? scores[key] ?? 0, (value) =>
            setScores((prev) => ({ ...prev, [key]: value })),
          ),
        )}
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
            disabled={incomplete}
            onPress={() => void submit()}
            className={`min-h-12 items-center justify-center rounded-xl bg-indigo-600 ${incomplete ? 'opacity-50' : ''}`}
          >
            <Text className="font-semibold text-white">{busy ? 'Đang gửi…' : 'Gửi đánh giá'}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}
