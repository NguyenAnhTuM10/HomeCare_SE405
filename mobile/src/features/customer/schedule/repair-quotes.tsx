import { useCallback, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { WalletCards } from 'lucide-react-native';
import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import type { RepairEstimate } from '@homecare/shared';
import { api, quotePhotoSource } from '@/lib/api-client';
import { formatBookingAmount as money } from '../booking/booking-draft';

export function RepairQuotes({
  id,
  active,
  reload,
}: {
  id: string;
  active: boolean;
  reload: () => Promise<void>;
}) {
  const path = '/bookings/' + id + '/quotes';
  const [quotes, setQuotes] = useState<RepairEstimate[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useFocusEffect(
    useCallback(() => {
      if (busy) return;
      let live = true;
      let timer: ReturnType<typeof setTimeout>;
      async function refresh() {
        try {
          const data = await api<RepairEstimate[]>(path);
          if (live) {
            setQuotes(data);
            setError('');
          }
        } catch {
          if (live) setError('Chưa tải được báo giá.');
        }
        if (live && active) timer = setTimeout(() => void refresh(), 15000);
      }
      void refresh();
      return () => {
        live = false;
        clearTimeout(timer);
      };
    }, [active, busy, path]),
  );
  async function decide(quote: RepairEstimate, approved: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api<Pick<RepairEstimate, 'id' | 'approved'>>(
        path + '/' + quote.id + '/decision',
        {
          method: 'POST',
          body: { approved },
          idempotencyKey: randomUUID(),
        },
      );
      setQuotes((rows) =>
        rows.map((row) => (row.id === result.id ? { ...row, approved: result.approved } : row)),
      );
      await reload();
    } catch {
      setError('Chưa xác nhận được quyết định. Vui lòng kiểm tra lại.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-3">
      {!!error && (
        <Text accessibilityRole="alert" className="text-rose-700">
          {error}
        </Text>
      )}
      {quotes.map((quote, index) => {
        const pending = quote.approved === null;
        return (
          <View key={quote.id} className="gap-4 rounded-3xl bg-slate-950 p-5">
            <View className="flex-row items-center gap-3">
              <View className="rounded-2xl bg-orange-400 p-3">
                <WalletCards size={20} color="#020617" />
              </View>
              <View className="flex-1">
                <Text className="text-base font-bold text-white">
                  {index === quotes.length - 1 ? 'Báo giá sửa chữa' : 'Báo giá bổ sung'}
                </Text>
                <Text className="text-slate-300">
                  {pending
                    ? active
                      ? 'Chờ bạn duyệt'
                      : 'Đã hết hiệu lực'
                    : quote.approved
                      ? 'Đã duyệt'
                      : 'Đã từ chối'}
                </Text>
              </View>
            </View>
            <Text className="text-slate-200">{quote.note}</Text>
            <View className="flex-row flex-wrap gap-2">
              {quote.photos.map((uri, i) => (
                <Image
                  key={i}
                  source={quotePhotoSource(id, quote.id, uri)}
                  accessibilityLabel={'Ảnh tình trạng ' + (i + 1)}
                  className="h-28 w-28 rounded-xl"
                />
              ))}
            </View>
            <Text className="text-slate-300">
              Tổng trước báo giá · {money(quote.total - quote.amount)}
            </Text>
            {quote.lines.map((line) => (
              <View key={line.code} className="flex-row gap-2">
                <Text className="flex-1 text-slate-300">{line.title}</Text>
                <Text className="font-semibold text-white">{money(line.price)}</Text>
              </View>
            ))}
            <View className="flex-row justify-between border-t border-slate-700 pt-4">
              <Text className="font-bold text-white">
                {pending
                  ? 'Tổng nếu duyệt'
                  : quote.approved
                    ? 'Tổng sau khi duyệt'
                    : 'Tổng giữ nguyên'}
              </Text>
              <Text className="font-bold text-orange-300">
                {money(quote.approved === false ? quote.total - quote.amount : quote.total)}
              </Text>
            </View>
            {active && pending && (
              <>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void decide(quote, true)}
                  className="h-12 items-center justify-center rounded-2xl bg-orange-400"
                >
                  <Text className="font-bold text-slate-950">
                    {busy ? 'Đang gửi…' : 'Duyệt báo giá'}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void decide(quote, false)}
                  className="h-12 items-center justify-center rounded-2xl border border-slate-600"
                >
                  <Text className="font-bold text-white">Từ chối</Text>
                </Pressable>
              </>
            )}
          </View>
        );
      })}
    </View>
  );
}
