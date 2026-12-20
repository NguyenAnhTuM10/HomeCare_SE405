/**
 * Màn theo dõi HC-99. GET /disputes/me phân trang theo cursor.
 * GET /disputes/:id cấp URL ảnh mới mỗi lần mở chi tiết.
 */
import type {
  Dispute,
  DisputeDetail,
  DisputeList,
  DisputeOutcome,
  DisputeStatus,
} from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { formatBookingAmount } from '@/features/customer/booking/booking-draft';
import { api } from '@/lib/api-client';
import { leaveSupport, SupportScreen } from '../screen';
import { Photos } from './photos';
import { labels } from './state';

const statuses: Record<DisputeStatus, [string, string]> = {
  OPEN: ['Đang chờ', 'bg-amber-100 text-amber-900'],
  REVIEWING: ['Đang xem xét', 'bg-indigo-100 text-indigo-800'],
  RESOLVED: ['Đã giải quyết', 'bg-emerald-100 text-emerald-800'],
  REJECTED: ['Bị từ chối', 'bg-rose-100 text-rose-800'],
};
const outcomes: Record<DisputeOutcome, string> = {
  REFUND: 'Hoàn tiền',
  REDO: 'Làm lại',
  REJECTED: 'Từ chối',
  NO_ACTION: 'Không xử lý thêm',
  CASH_PAID: 'Ghi nhận bạn đã trả tiền mặt',
  CASH_UNPAID: 'Ghi nhận bạn chưa trả tiền mặt',
};

function Summary({ item }: { item: Dispute }) {
  const [label, color] = statuses[item.status];
  return (
    <View className="flex-1 gap-2">
      <Text className={'self-start rounded-full px-3 py-1 text-xs font-semibold ' + color}>
        {label}
      </Text>
      <Text className="text-base font-bold text-slate-950">{labels[item.kind]}</Text>
      <Text className="text-xs text-slate-500">
        {new Date(item.createdAt).toLocaleString('vi-VN')}
      </Text>
    </View>
  );
}

function Detail({ item }: { item: DisputeDetail }) {
  return (
    <>
      <View className="gap-4 rounded-2xl border border-slate-200 bg-white p-4">
        <Summary item={item} />
        <Text className="leading-6 text-slate-700">{item.description}</Text>
        <Photos uris={item.photos.map((photo) => photo.url)} />
      </View>
      <View className="gap-2 rounded-2xl border border-slate-200 bg-white p-4">
        <Text className="font-bold text-slate-950">Cách xử lý</Text>
        <Text className="text-slate-700">
          {item.outcome ? outcomes[item.outcome] : 'Chưa có kết quả'}
        </Text>
        {item.refundAmount !== null && (
          <Text className="font-semibold text-emerald-700">
            Số tiền hoàn: {formatBookingAmount(item.refundAmount)}
          </Text>
        )}
        {!!item.resolutionNote && (
          <Text className="leading-6 text-slate-700">Ghi chú: {item.resolutionNote}</Text>
        )}
      </View>
    </>
  );
}

export default function Disputes() {
  const [id, setId] = useState<string | null>(null);
  const [page, setPage] = useState<DisputeList | null>(null);
  const [detail, setDetail] = useState<DisputeDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const load = useCallback(
    async (cursor?: string) => {
      // Bỏ phản hồi cũ nếu khách đã đổi màn hoặc kéo tải lại giữa lúc phân trang.
      const request = ++generation.current;
      setBusy(true);
      setError(false);
      try {
        if (id) {
          const data = await api<DisputeDetail>('/disputes/' + encodeURIComponent(id));
          if (request === generation.current) setDetail(data);
        } else {
          const data = await api<DisputeList>(
            '/disputes/me' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
          );
          if (request === generation.current)
            setPage((old) =>
              cursor && old ? { ...data, items: [...old.items, ...data.items] } : data,
            );
        }
      } catch {
        if (request === generation.current) setError(true);
      } finally {
        if (request === generation.current) setBusy(false);
      }
    },
    [id],
  );
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        generation.current++;
      };
    }, [load]),
  );
  return (
    <SupportScreen
      title={id ? 'Chi tiết khiếu nại' : 'Khiếu nại của tôi'}
      back={() => (id ? setId(null) : leaveSupport())}
    >
      <ScrollView
        key={id ?? 'list'}
        contentContainerStyle={{ padding: 20, gap: 12 }}
        refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void load()} />}
      >
        {error && (
          <Pressable accessibilityRole="button" className="p-3" onPress={() => void load()}>
            <Text className="text-center text-rose-700">
              Không tải được khiếu nại. Chạm để thử lại.
            </Text>
          </Pressable>
        )}
        {id ? (
          detail?.id === id && <Detail item={detail} />
        ) : (
          <>
            {page?.items.length === 0 && (
              <Text className="py-8 text-center text-slate-600">Bạn chưa có khiếu nại nào.</Text>
            )}
            {page?.items.map((item) => (
              <Pressable
                accessibilityRole="button"
                key={item.id}
                onPress={() => setId(item.id)}
                className="flex-row items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4"
              >
                <Summary item={item} />
                <ChevronRight size={20} color="#64748b" />
              </Pressable>
            ))}
            {!!page?.nextCursor && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void load(page.nextCursor ?? undefined)}
                className="p-4"
              >
                <Text className="text-center font-semibold text-indigo-700">Xem thêm</Text>
              </Pressable>
            )}
          </>
        )}
        {busy && <ActivityIndicator color="#4338ca" />}
      </ScrollView>
    </SupportScreen>
  );
}
