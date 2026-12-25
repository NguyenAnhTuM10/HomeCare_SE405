/**
 * Thẻ báo giá trong chi tiết lịch khách. Mục 6.2 dùng cùng luồng duyệt cho lịch kiểm định.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { WalletCards } from 'lucide-react-native';
import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import type { RepairEstimate } from '@homecare/shared';
import { AuthImage } from '@/components/AuthImage';
import { clockLabel, useQuoteCountdown } from '@/features/resale/quote-countdown';
import { api, quotePhotoSource } from '@/lib/api-client';
import { formatBookingAmount as money } from '../booking/booking-draft';
import { quoteView } from './quote-state';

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
  const [expiredIds, setExpiredIds] = useState<string[]>([]);
  const refreshQuotes = useRef<(() => Promise<void>) | null>(null);
  const sending = useRef(false);
  const attempts = useRef(new Map<string, { approved: boolean; key: string }>());
  useFocusEffect(
    useCallback(() => {
      if (busy) return;
      let live = true;
      let timer: ReturnType<typeof setTimeout>;
      let requestVersion = 0;
      async function refresh() {
        // Lần tải do hết hạn thay thế lượt hỏi định kỳ đang chạy.
        clearTimeout(timer);
        const version = ++requestVersion;
        try {
          const data = await api<RepairEstimate[]>(path);
          if (!live || version !== requestVersion) return;
          setQuotes(data);
          setError('');
        } catch {
          if (!live || version !== requestVersion) return;
          setError('Chưa tải được báo giá.');
        }
        if (active) timer = setTimeout(() => void refresh(), 15000);
      }
      refreshQuotes.current = refresh;
      void refresh();
      return () => {
        live = false;
        refreshQuotes.current = null;
        clearTimeout(timer);
      };
    }, [active, busy, path]),
  );

  const expire = useCallback((quoteId: string) => {
    // Giữ khóa nút trong lúc server chưa ghi quyết định quá hạn (mục 6.2).
    setExpiredIds((ids) => (ids.includes(quoteId) ? ids : [...ids, quoteId]));
    void refreshQuotes.current?.();
  }, []);

  async function decide(quote: RepairEstimate, approved: boolean) {
    if (sending.current) return;
    // Giữ khóa của đúng quyết định khi mất mạng vì server có thể đã nhận yêu cầu.
    const previous = attempts.current.get(quote.id);
    const key = previous?.approved === approved ? previous.key : randomUUID();
    attempts.current.set(quote.id, { approved, key });
    sending.current = true;
    setBusy(true);
    try {
      const result = await api<Pick<RepairEstimate, 'id' | 'approved'>>(
        path + '/' + quote.id + '/decision',
        {
          method: 'POST',
          body: { approved },
          idempotencyKey: key,
        },
      );
      attempts.current.delete(quote.id);
      setQuotes((rows) =>
        rows.map((row) => (row.id === result.id ? { ...row, approved: result.approved } : row)),
      );
      await reload();
    } catch {
      setError('Chưa xác nhận được quyết định. Vui lòng kiểm tra lại.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (quotes.length === 0 && !error) return null;

  return (
    <View className="gap-3">
      {!!error && (
        <Text accessibilityRole="alert" className="text-rose-700">
          {error}
        </Text>
      )}
      {quotes.map((quote, index) => (
        <QuoteCard
          key={quote.id}
          id={id}
          quote={quote}
          active={active}
          busy={busy}
          title={index === quotes.length - 1 ? 'Báo giá sửa chữa' : 'Báo giá bổ sung'}
          locked={expiredIds.includes(quote.id)}
          onExpire={expire}
          decide={decide}
        />
      ))}
    </View>
  );
}

function QuoteCard({
  id,
  quote,
  active,
  busy,
  title,
  locked,
  onExpire,
  decide,
}: {
  id: string;
  quote: RepairEstimate;
  active: boolean;
  busy: boolean;
  title: string;
  locked: boolean;
  onExpire: (quoteId: string) => void;
  decide: (quote: RepairEstimate, approved: boolean) => Promise<void>;
}) {
  const pending = active && quote.approved === null && !quote.voided;
  const expiresInSec = pending && !locked ? quote.expiresInSec : undefined;
  const countdown = useQuoteCountdown(expiresInSec);
  const remaining =
    expiresInSec === undefined ? null : Math.min(expiresInSec, countdown ?? expiresInSec);
  const left = locked ? 0 : remaining;
  const expired = pending && left === 0;
  const view = quoteView(quote, active, left);
  const disabled = busy || !view.canDecide;

  useEffect(() => {
    if (expired && !locked) onExpire(quote.id);
  }, [expired, locked, onExpire, quote.id]);

  return (
    <View className="gap-4 rounded-3xl bg-slate-950 p-5">
      <View className="flex-row items-center gap-3">
        <View className="rounded-2xl bg-orange-400 p-3">
          <WalletCards size={20} color="#020617" />
        </View>
        <View className="flex-1">
          <Text className="text-base font-bold text-white">{title}</Text>
          <Text className="text-slate-300">{view.status}</Text>
        </View>
      </View>
      <Text className="text-slate-200">{quote.note}</Text>
      <View className="flex-row flex-wrap gap-2">
        {quote.photos.map((uri, i) => (
          <AuthImage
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
      <View className="flex-row justify-between gap-4 border-t border-slate-700 pt-4">
        <Text className="flex-1 font-bold text-white">{view.totalLabel}</Text>
        <Text className="font-bold text-orange-300">{money(view.total)}</Text>
      </View>
      {(view.canDecide || expired) && (
        <>
          {left !== null && (
            <View className="gap-1">
              <Text className="font-semibold text-orange-300">Còn {clockLabel(left)} để duyệt</Text>
              {view.notes.map((note) => (
                <Text key={note} className="text-sm text-slate-200">
                  {note}
                </Text>
              ))}
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => void decide(quote, true)}
            className="h-12 items-center justify-center rounded-2xl bg-orange-400"
          >
            <Text className="font-bold text-slate-950">{busy ? 'Đang gửi…' : 'Duyệt báo giá'}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => void decide(quote, false)}
            className="h-12 items-center justify-center rounded-2xl border border-slate-600"
          >
            <Text className="font-bold text-white">Từ chối</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}
