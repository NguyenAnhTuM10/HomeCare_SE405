import { ServerEvent, type NotificationView } from '@homecare/shared';
import { router, useFocusEffect } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/auth-context';
import { ApiError } from '@/lib/api-client';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import {
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATION_PAGE_SIZE,
} from './notifications-api';
import {
  formatNotificationTime,
  markAllReadLocally,
  markReadLocally,
  mergeNotifications,
  presentNotification,
  type NotificationTone,
} from './notification-state';
import { goToNotificationTarget } from './open-notification';
import type { NotificationRole } from './notification-target';

const DOT_CLASS: Record<NotificationTone, string> = {
  rose: 'bg-rose-500',
  amber: 'bg-amber-500',
  sky: 'bg-sky-500',
  emerald: 'bg-emerald-500',
  slate: 'bg-slate-500',
};

function errorMessage(failure: unknown) {
  return failure instanceof ApiError
    ? failure.message
    : 'Không thể kết nối máy chủ. Vui lòng thử lại.';
}

function NotificationRow({
  item,
  onPress,
}: {
  item: NotificationView;
  onPress: (item: NotificationView) => void;
}) {
  const { label, tone } = presentNotification(item);
  const unread = !item.readAt;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${unread ? 'Chưa đọc. ' : ''}${item.title}. ${item.body}`}
      onPress={() => onPress(item)}
      className={`rounded-lg p-3 active:bg-slate-50 ${unread ? 'bg-sky-50' : ''}`}
    >
      <View className="flex-row items-start gap-3">
        <View className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${DOT_CLASS[tone]}`} />
        <View className="min-w-0 flex-1">
          <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
            {label} · {formatNotificationTime(item.createdAt)}
          </Text>
          <Text className={`mt-1 text-slate-950 ${unread ? 'font-bold' : 'font-semibold'}`}>
            {item.title}
          </Text>
          <Text className="mt-1 text-sm leading-5 text-slate-500">{item.body}</Text>
        </View>
      </View>
    </Pressable>
  );
}

/**
 * HC-93 · Màn Thông báo (Chuông) cho khách và thợ. Giống bảng thông báo của prototype
 * (`legacy/web/src/customer/App.jsx`), mở toàn màn hình trên điện thoại. Spec:
 * docs/specs/mobile-notifications.md.
 */
export default function NotificationsScreen() {
  const { user } = useAuth();
  const role: NotificationRole = user?.role === 'TECHNICIAN' ? 'TECHNICIAN' : 'CUSTOMER';

  const [items, setItems] = useState<NotificationView[]>([]);
  const [total, setTotal] = useState(0);
  const [unread, setUnread] = useState(0);
  const [page, setPage] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const version = useRef(0);
  const focused = useRef(false);
  const knownIds = useRef(new Set<string>());
  /** FlatList có thể gọi `onEndReached` hai lần trước khi state kịp đổi. */
  const loadingMoreRef = useRef(false);
  /** Có `notification.created` trong lúc đang tải lại: tải thêm lần nữa để không mất mục đó. */
  const reloading = useRef(false);
  const staleReload = useRef(false);
  const opening = useRef(new Set<string>());

  useEffect(() => {
    knownIds.current = new Set(items.map((item) => item.id));
  }, [items]);

  const goBack = useCallback(() => {
    router.navigate(role === 'TECHNICIAN' ? '/technician/jobs' : '/customer/home');
  }, [role]);

  /** Tải lại từ trang đầu: lúc mở màn, kéo xuống, socket nối lại. */
  const reload = useCallback(async (): Promise<void> => {
    const current = ++version.current;
    reloading.current = true;
    staleReload.current = false;
    setError('');
    try {
      const [first, count] = await Promise.all([listNotifications(1), getUnreadCount()]);
      if (current !== version.current) return;
      setItems(first.items);
      setTotal(first.total);
      setUnread(count.count);
      setPage(1);
      setLoaded(true);
    } catch (failure) {
      if (current === version.current) setError(errorMessage(failure));
    } finally {
      if (current === version.current) {
        reloading.current = false;
        setRefreshing(false);
        if (staleReload.current) void reload();
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void reload();
      // Màn là tab ẩn: nút Back của Android theo lịch sử tab sẽ về tab đầu, nên về thẳng màn trước.
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        goBack();
        return true;
      });
      return () => {
        focused.current = false;
        version.current += 1;
        back.remove();
      };
    }, [reload, goBack]),
  );

  useRealtime<NotificationView>(ServerEvent.NOTIFICATION_CREATED, (notification) => {
    if (!focused.current || knownIds.current.has(notification.id)) return;
    if (reloading.current) staleReload.current = true;
    knownIds.current.add(notification.id);
    setItems((current) => mergeNotifications(current, [notification]));
    setTotal((count) => count + 1);
    if (!notification.readAt) setUnread((count) => count + 1);
  });
  useRealtimeReconnect(() => {
    if (focused.current) void reload();
  });

  const hasMore = loaded && page * NOTIFICATION_PAGE_SIZE < total;

  async function loadMore() {
    if (!hasMore || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    const current = version.current;
    setLoadingMore(true);
    try {
      const next = await listNotifications(page + 1);
      if (current !== version.current) return;
      setItems((existing) => mergeNotifications(existing, next.items));
      setTotal(next.total);
      setPage(page + 1);
    } catch (failure) {
      if (current === version.current) setError(errorMessage(failure));
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }

  function open(item: NotificationView) {
    if (!item.readAt && !opening.current.has(item.id)) {
      opening.current.add(item.id);
      setItems((current) => markReadLocally(current, item.id, new Date().toISOString()));
      setUnread((count) => Math.max(0, count - 1));
      // Lỗi thì lần tải sau vẫn thấy chưa đọc; không chặn việc mở màn liên quan.
      void markNotificationRead(item.id).catch(() => undefined);
    }
    goToNotificationTarget(role, { type: item.type, data: item.data ?? {} });
  }

  async function markAll() {
    if (markingAll || unread === 0) return;
    setMarkingAll(true);
    setError('');
    try {
      await markAllNotificationsRead();
      setItems((current) => markAllReadLocally(current, new Date().toISOString()));
      setUnread(0);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setMarkingAll(false);
    }
  }

  const canMarkAll = unread > 0 && !markingAll;

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} className="flex-1 bg-slate-50">
      <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={goBack}
          className="p-2"
        >
          <ArrowLeft size={22} color="#334155" />
        </Pressable>
        <View className="min-w-0 flex-1">
          <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
            Thông báo
          </Text>
          <Text className="text-xs text-slate-500">
            {total} cập nhật từ hệ thống{unread > 0 ? ` · ${unread} chưa đọc` : ''}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !canMarkAll }}
          disabled={!canMarkAll}
          onPress={() => void markAll()}
          className="min-h-11 justify-center px-1"
        >
          {markingAll ? (
            <ActivityIndicator color="#0369a1" />
          ) : (
            <Text className={`text-xs font-bold ${canMarkAll ? 'text-sky-700' : 'text-slate-300'}`}>
              Đánh dấu đã đọc
            </Text>
          )}
        </Pressable>
      </View>

      {error && loaded ? (
        <Text accessibilityRole="alert" className="bg-rose-50 px-4 py-2 text-sm text-rose-800">
          {error}
        </Text>
      ) : null}

      {!loaded ? (
        <View className="flex-1 items-center justify-center gap-3 p-6">
          {error ? (
            <>
              <Text accessibilityRole="alert" className="text-center text-sm text-rose-800">
                {error}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => void reload()}
                className="h-10 justify-center rounded-xl bg-slate-950 px-4 active:bg-slate-800"
              >
                <Text className="text-sm font-bold text-white">Thử lại</Text>
              </Pressable>
            </>
          ) : (
            <ActivityIndicator accessibilityLabel="Đang tải thông báo" />
          )}
        </View>
      ) : (
        <FlatList
          className="flex-1"
          contentContainerClassName="m-4 gap-1 rounded-2xl border border-slate-200 bg-white p-2"
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <NotificationRow item={item} onPress={open} />}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.5}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void reload();
              }}
            />
          }
          ListEmptyComponent={
            <Text className="p-6 text-center text-sm font-semibold text-slate-500">
              Hiện chưa có thông báo mới.
            </Text>
          }
          ListFooterComponent={
            loadingMore ? <ActivityIndicator className="py-3" color="#0369a1" /> : undefined
          }
        />
      )}
    </SafeAreaView>
  );
}
