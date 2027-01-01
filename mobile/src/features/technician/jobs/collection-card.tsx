/**
 * Thẻ HC-105 trong chi tiết công việc đã xong, đọc và hiển thị trạng thái thu tiền.
 * KTV dùng thẻ để xác nhận tiền mặt theo PAY-6 và xem kết quả từ server.
 */
import { technicianCollectionSchema, type TechnicianCollection } from '@homecare/shared';
import { Link, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, type RefObject } from 'react';
import { ActivityIndicator, AppState, Pressable, Text, View } from 'react-native';
import { api, ApiError } from '@/lib/api-client';
import { collectionAmount, collectionView, shouldPollCollection } from './collection-state';
import { runJobAction, type JobActionAttempt } from './job-action';

export function CollectionCard({
  bookingId,
  ownerId,
  attempt,
  done,
  onPaid,
}: {
  bookingId: string;
  ownerId?: string;
  attempt: RefObject<JobActionAttempt>;
  done: boolean;
  /** Gọi khi server báo đã trả đủ; phải giữ nguyên tham chiếu giữa các lần vẽ (useCallback). */
  onPaid: () => void;
}) {
  const [collection, setCollection] = useState<TechnicianCollection | null>(null);
  const [readError, setReadError] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmTotal, setConfirmTotal] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const focused = useRef(false);
  const request = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef<TechnicianCollection | null>(null);

  const reload = useCallback(
    async function read() {
      if (!focused.current) return;
      clearTimeout(timer.current);
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;

      try {
        const next = technicianCollectionSchema.parse(
          await api(`/payments/bookings/${encodeURIComponent(bookingId)}/collection`, {
            ownerId,
            signal: controller.signal,
          }),
        );
        if (controller.signal.aborted) return;
        if (next.bookingId !== bookingId) throw new Error('Sai mã công việc.');
        latest.current = next;
        setCollection(next);
        setReadError(false);
        // Nếu server đổi phương thức hoặc tổng tiền, KTV phải xác nhận lại theo dữ liệu mới.
        setConfirmTotal((total) => (next.state === 'READY' && next.total === total ? total : null));
        if (next.state !== 'READY') setSubmitError('');
        if (next.state === 'PAID' && done) onPaid();
      } catch {
        if (controller.signal.aborted) return;
        latest.current = null;
        setCollection(null);
        setConfirmTotal(null);
        setReadError(true);
      } finally {
        // PAY-6: đọc lại khi còn chờ xử lý. Hủy lần đọc cũ để dữ liệu đến muộn không ghi đè.
        if (!controller.signal.aborted && shouldPollCollection(latest.current)) {
          if (AppState.currentState === 'active' || AppState.currentState === null) {
            timer.current = setTimeout(() => void read(), 5000);
          }
        }
      }
    },
    [bookingId, done, onPaid, ownerId],
  );

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void reload();
      const listener = AppState.addEventListener('change', (state) => {
        if (state === 'active') void reload();
        else clearTimeout(timer.current);
      });
      return () => {
        focused.current = false;
        request.current?.abort();
        clearTimeout(timer.current);
        listener.remove();
        latest.current = null;
        setCollection(null);
        setConfirmTotal(null);
      };
    }, [reload]),
  );

  async function collectCash() {
    const current = latest.current;
    if (attempt.current.busy || current?.state !== 'READY' || current.total !== confirmTotal)
      return;

    // Mục 10: chỉ gửi mã booking. Server kiểm tra KTV được phân công, trạng thái và số tiền.
    setSaving(true);
    setConfirmTotal(null);
    setSubmitError('');
    try {
      await runJobAction(
        attempt.current,
        (idempotencyKey) =>
          api('/payments/cash/collected', {
            method: 'POST',
            body: { bookingId },
            idempotencyKey,
            ownerId,
          }),
        reload,
      );
    } catch (failure) {
      if (focused.current && latest.current?.state !== 'PAID') {
        setSubmitError(
          failure instanceof ApiError
            ? failure.message
            : 'Không thể ghi nhận tiền mặt. Vui lòng thử lại.',
        );
      }
    } finally {
      setSaving(false);
    }
  }

  const view = collection && collectionView(collection, done);
  if (collection && !view) return null;
  // Đang làm mà chưa đọc được thì im lặng, thẻ chỉ bắt buộc hiện khi tới lúc thu tiền.
  if (!collection && !done) return null;

  return (
    <View className="gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <Text className="text-lg font-bold text-slate-950">Thu tiền</Text>
      {readError ? (
        <>
          <Text accessibilityRole="alert" className="text-sm text-rose-700">
            Không thể tải trạng thái thu tiền. Vui lòng thử lại.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void reload()}
            className="min-h-11 justify-center"
          >
            <Text className="font-bold text-sky-700">Tải lại</Text>
          </Pressable>
        </>
      ) : view && collection ? (
        <>
          <Text accessibilityLiveRegion="polite" className="font-semibold text-slate-900">
            {view.title}
          </Text>
          <Text className="text-2xl font-bold text-slate-950">{collectionAmount(collection)}</Text>
          {view.detail && <Text className="text-sm text-slate-600">{view.detail}</Text>}
          {view.action === 'cash' && (
            <>
              {submitError ? (
                <Text accessibilityRole="alert" className="text-sm text-rose-700">
                  {submitError}
                </Text>
              ) : null}
              {confirmTotal !== null && (
                <View className="gap-1">
                  <Text
                    accessibilityLiveRegion="polite"
                    className="text-sm font-semibold text-slate-900"
                  >
                    Bạn đã nhận đủ {collectionAmount(collection)} từ khách?
                  </Text>
                  <Text className="text-sm text-slate-600">
                    Sau khi xác nhận, đơn hoàn tất và không sửa lại được.
                  </Text>
                </View>
              )}
              <Pressable
                accessibilityRole="button"
                disabled={saving || attempt.current.busy}
                onPress={() =>
                  confirmTotal === null ? setConfirmTotal(collection.total) : void collectCash()
                }
                className="min-h-11 items-center justify-center rounded-xl bg-sky-600 disabled:opacity-50"
              >
                <Text className="font-bold text-white">
                  {saving
                    ? 'Đang ghi nhận…'
                    : confirmTotal === null
                      ? 'Đã thu tiền mặt'
                      : 'Xác nhận đã thu'}
                </Text>
              </Pressable>
              {confirmTotal !== null && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConfirmTotal(null)}
                  className="min-h-11 items-center justify-center"
                >
                  <Text className="font-semibold text-slate-600">Quay lại</Text>
                </Pressable>
              )}
            </>
          )}
          {view.action === 'earnings' && (
            <Link href="/technician/earnings" asChild>
              <Pressable accessibilityRole="button" className="min-h-11 justify-center">
                <Text className="font-bold text-sky-700">Xem thu nhập</Text>
              </Pressable>
            </Link>
          )}
        </>
      ) : (
        <ActivityIndicator color="#0284c7" />
      )}
    </View>
  );
}
