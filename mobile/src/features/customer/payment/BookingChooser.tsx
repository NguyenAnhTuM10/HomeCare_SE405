import type { BookingListResponse } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { ChevronRight, ReceiptText } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { ApiError } from '@/lib/api-client';
import { listPayableBookings } from './payment-api';
import { currency } from './payment-state';

export function BookingChooser({ onSelect }: { onSelect: (bookingId: string) => void }) {
  const [bookings, setBookings] = useState<BookingListResponse>({ items: [], nextCursor: null });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestVersion = useRef(0);

  const load = useCallback(async (cursor?: string) => {
    const version = ++requestVersion.current;
    setLoading(true);
    setError(null);
    try {
      const result = await listPayableBookings(cursor);
      if (version !== requestVersion.current) return;
      setBookings((prior) => ({
        nextCursor: result.nextCursor,
        items: cursor
          ? [
              ...prior.items,
              ...result.items.filter((item) => !prior.items.some(({ id }) => item.id === id)),
            ]
          : result.items,
      }));
    } catch (cause) {
      if (version !== requestVersion.current) return;
      if (!cursor) setBookings({ items: [], nextCursor: null });
      setError(cause instanceof ApiError ? cause.message : 'Không thể tải danh sách lịch.');
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        ++requestVersion.current;
      };
    }, [load]),
  );

  return (
    <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-5">
      <View className="flex-row items-center gap-3">
        <ReceiptText size={20} color="#0e7490" />
        <Text accessibilityRole="header" className="flex-1 text-xl font-bold text-slate-950">
          Hóa đơn cần thanh toán
        </Text>
      </View>
      {error && (
        <Text accessibilityRole="alert" className="text-rose-800">
          {error}
        </Text>
      )}
      {loading && <ActivityIndicator accessibilityLabel="Đang tải hóa đơn" />}
      {!error && !loading && !bookings.items.length && (
        <Text className="text-slate-600">
          {bookings.nextCursor
            ? 'Trang này chưa có hóa đơn cần thanh toán.'
            : 'Không có hóa đơn nào cần thanh toán.'}
        </Text>
      )}
      {bookings.items.map((booking) => (
        <Pressable
          key={booking.id}
          accessibilityRole="button"
          onPress={() => onSelect(booking.id)}
          className="flex-row items-center gap-3 rounded-2xl border border-cyan-200 bg-cyan-50 p-4 active:bg-cyan-100"
        >
          <View className="flex-1 gap-1">
            <Text className="font-semibold text-slate-950">{booking.service.title}</Text>
            <Text className="text-sm text-slate-600">{booking.code}</Text>
            <Text className="text-sm text-slate-600">
              {booking.status === 'WORK_DONE'
                ? 'Thợ đã làm xong'
                : 'Trả trước được, hoặc trả khi xong'}
            </Text>
            <Text className="font-bold text-cyan-800">{currency.format(booking.total)}</Text>
          </View>
          <ChevronRight size={18} color="#0e7490" />
        </Pressable>
      ))}
      {!loading && (bookings.nextCursor || error) && (
        <Pressable
          accessibilityRole="button"
          onPress={() => void load(bookings.nextCursor ?? undefined)}
          className="min-h-12 justify-center rounded-xl border border-slate-200 px-4"
        >
          <Text className="text-center font-semibold text-cyan-800">
            {error ? 'Thử lại' : 'Tải thêm lịch'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
