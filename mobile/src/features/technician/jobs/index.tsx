import { activeFailure, useProgress } from './progress';
import {
  ServerEvent,
  technicianJobSchema,
  technicianJobsQuerySchema,
  type TechnicianJob,
} from '@homecare/shared';
import { Link, useFocusEffect } from 'expo-router';
import { ChevronRight, ClipboardList, LogOut } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/auth-context';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { api } from '@/lib/api-client';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import { JobSummary } from './job-summary';

const limit = 25;

export default function TechnicianJobs() {
  const { user, signOut } = useAuth();
  const progress = useProgress(user?.id);
  const [jobs, setJobs] = useState<TechnicianJob[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const failure = activeFailure(progress.failure, jobs);

  // `quiet`: tải ngầm khi có thông báo, giữ danh sách cũ trên màn hình tới khi có dữ liệu mới.
  const load = useCallback(async (cursor?: string, quiet = false) => {
    const id = ++request.current;
    if (!quiet) {
      setLoading(true);
      setError('');
    }
    if (!cursor && !quiet) {
      setJobs([]);
      setHasMore(false);
    }
    try {
      const query = technicianJobsQuerySchema.parse({ limit, cursor });
      const suffix = query.cursor ? `&cursor=${encodeURIComponent(query.cursor)}` : '';
      const result = await api<unknown>(`/technician/jobs?limit=${query.limit}${suffix}`);
      const page = technicianJobSchema.array().parse(result);
      if (id !== request.current) return;
      setJobs((current) =>
        cursor
          ? [...current, ...page.filter((job) => !current.some(({ id }) => id === job.id))]
          : page,
      );
      setHasMore(page.length === limit);
    } catch (failure) {
      if (id === request.current && !quiet) {
        setError(failure instanceof Error ? failure.message : 'Không thể tải danh sách công việc.');
      }
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (progress.revision > 0) void load();
  }, [load, progress.revision]);

  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void load();
      return () => {
        focused.current = false;
        request.current += 1;
      };
    }, [load]),
  );

  // Lời mời nhận việc có hạn, nên danh sách đang mở phải tự hiện việc mới khi có thông báo, thợ không
  // cần kéo để tải lại. Sự kiện lúc mất mạng không được phát lại nên nối lại thì cũng đọc lại.
  const refreshOpenList = () => {
    if (focused.current) void load(undefined, !loading);
  };
  useRealtime(ServerEvent.NOTIFICATION_CREATED, refreshOpenList);
  useRealtimeReconnect(refreshOpenList);

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-100">
      <View className="border-b border-slate-200 bg-white px-4 py-4">
        <View className="flex-row items-center justify-between gap-3">
          <View className="flex-1">
            <Text className="text-sm font-semibold uppercase tracking-wide text-sky-700">
              Ca làm việc hôm nay
            </Text>
            <Text className="mt-1 text-xl font-bold text-slate-950">
              Xin chào, {user?.fullName}
            </Text>
          </View>
          <NotificationBell />
          <Pressable
            accessibilityRole="button"
            disabled={signingOut}
            onPress={() => {
              setSigningOut(true);
              void signOut().finally(() => setSigningOut(false));
            }}
            className="min-h-11 flex-row items-center gap-2 rounded-xl border border-slate-200 px-3"
          >
            {signingOut ? <ActivityIndicator /> : <LogOut size={16} color="#020617" />}
            <Text className="text-sm font-bold text-slate-950">Đăng xuất</Text>
          </Pressable>
        </View>
      </View>

      {progress.jobs.length ? (
        <Text className="bg-amber-50 p-3 text-amber-800">
          {progress.jobs.length} cập nhật đang chờ đồng bộ
        </Text>
      ) : null}
      {failure ? (
        <Text accessibilityRole="alert" className="p-3 text-rose-700">
          {failure.message}
        </Text>
      ) : null}
      <FlatList
        className="mx-4 mt-6 rounded-3xl border border-slate-200 bg-white"
        contentContainerClassName="gap-4 p-5"
        data={jobs}
        keyExtractor={(job) => job.id}
        ListHeaderComponent={
          <View className="flex-row items-center gap-3">
            <View className="h-10 w-10 items-center justify-center rounded-2xl bg-slate-100">
              <ClipboardList size={20} color="#334155" />
            </View>
            <Text className="text-lg font-bold text-slate-950">Danh sách công việc</Text>
          </View>
        }
        renderItem={({ item }) => (
          <Link
            href={{ pathname: '/technician/jobs/[bookingId]', params: { bookingId: item.id } }}
            asChild
          >
            <Pressable className="flex-row items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 active:border-sky-400 active:bg-sky-50">
              <View className="flex-1">
                <JobSummary job={item} />
              </View>
              <ChevronRight size={18} color="#64748b" />
            </Pressable>
          </Link>
        )}
        ListEmptyComponent={
          loading || error ? undefined : (
            <Text className="text-sm text-slate-600">Chưa có công việc.</Text>
          )
        }
        ListFooterComponent={
          <View className="gap-3">
            {error ? (
              <Text accessibilityRole="alert" className="text-sm text-rose-700">
                {error}
              </Text>
            ) : null}
            {loading ? <ActivityIndicator color="#0284c7" /> : null}
            {(hasMore || error) && !loading ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void load(jobs.at(-1)?.id)}
                className="min-h-11 items-center justify-center rounded-xl bg-slate-100 px-4"
              >
                <Text className="font-bold text-slate-950">{error ? 'Thử lại' : 'Tải thêm'}</Text>
              </Pressable>
            ) : null}
          </View>
        }
        refreshing={loading && jobs.length === 0}
        onRefresh={() => void load()}
      />
    </SafeAreaView>
  );
}
