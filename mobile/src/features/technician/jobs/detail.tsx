// Màn chi tiết công việc KTV, mở phiếu riêng cho ca kiểm định theo spec resale §11.
// Danh sách công việc gọi màn này để chuyển tiến độ và mở báo cáo.
import { useAuth } from '@/auth/auth-context';
import { activeFailure, enqueueProgress, useProgress } from './progress';
import { jobProgressSchema } from '@homecare/shared';
import { ArrivalContactPanel, OnsitePanel } from './onsite-panel';
import type { Onsite } from '@homecare/shared';
import {
  technicianJobActionResponseSchema,
  technicianJobSchema,
  technicianJobTransitionSchema,
  type TechnicianJob,
  type TechnicianJobTransition,
} from '@homecare/shared';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, CheckCircle2, PlayCircle } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChatButton } from '@/features/chat/chat-button';
import { ApiError, api } from '@/lib/api-client';
import { OfferActions } from './offer-actions';
import { JobSummary } from './job-summary';
import { syncTracking } from '@/lib/location';
import { CollectionCard } from './collection-card';
import { JobChecklist, useChecklist } from '../checklist';
import {
  canFinishInspection,
  jobDetailActions,
  runJobAction,
  type JobActionAttempt,
} from './job-action';

export default function TechnicianJobDetail() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  // A new route parameter gets fresh form and request state.
  return <JobDetail key={bookingId} bookingId={bookingId} />;
}

function JobDetail({ bookingId }: { bookingId: string }) {
  const { user } = useAuth();
  const progress = useProgress(user?.id);
  const { checked, complete } = useChecklist(bookingId);
  const pending = progress.jobs.includes(bookingId);
  const path = `/technician/jobs/${encodeURIComponent(bookingId)}`;
  const [job, setJob] = useState<TechnicianJob | null>(null);
  const [onsite, setOnsite] = useState<Onsite | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [returning, setReturning] = useState(false);
  const [confirmingInspection, setConfirmingInspection] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const requestInProgress = useRef(false);
  const inspectionAttempt = useRef<JobActionAttempt>({ busy: false });
  const collectionAttempt = useRef<JobActionAttempt>({ busy: false });
  const readVersion = useRef(0);
  const focused = useRef(false);

  const load = useCallback(async () => {
    if (!focused.current) return;
    const version = ++readVersion.current;
    setOnsite(null);
    setLoading(true);
    setJob(null);
    setError('');
    try {
      const result = technicianJobSchema.parse(await api<unknown>(path));
      if (version === readVersion.current) setJob(result);
      return result;
    } catch (failure) {
      if (version === readVersion.current) {
        setError(failure instanceof Error ? failure.message : 'Không thể tải công việc.');
      }
    } finally {
      if (version === readVersion.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    if (progress.revision > 0) void load();
  }, [load, progress.revision]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      if (!requestInProgress.current) {
        setNotice('');
        void load();
      }
      return () => {
        focused.current = false;
        readVersion.current += 1;
        setJob(null);
        setReturning(false);
        setConfirmingInspection(false);
        setReason('');
      };
    }, [load]),
  );

  // Khi thợ vào phạm vi 100 m, server tự chuyển sang "Đã đến" (TEC-2) mà không gửi thông báo cho thợ.
  // Vì vậy lúc đang di chuyển, màn này hỏi lại trạng thái mỗi 10 giây và chỉ tải lại khi có thay đổi.
  const status = job?.status;
  useFocusEffect(
    useCallback(() => {
      if (status !== 'EN_ROUTE') return;
      let active = true;
      const timer = setInterval(() => {
        if (requestInProgress.current) return;
        void api<unknown>(path)
          .then((result) => {
            const latest = technicianJobSchema.parse(result);
            if (active && !requestInProgress.current && latest.status !== status) void load();
          })
          // Mất mạng thì bỏ qua, lượt sau hỏi lại.
          .catch(() => undefined);
      }, 10_000);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }, [load, path, status]),
  );

  // Khi API báo đã thanh toán, lấy trạng thái mới để hiện "Hoàn thành" mà vẫn giữ thẻ Thu tiền.
  const onPaid = useCallback(() => {
    const version = readVersion.current;
    void api<unknown>(path)
      .then((result) => {
        const latest = technicianJobSchema.parse(result);
        if (focused.current && version === readVersion.current) setJob(latest);
      })
      // Nhãn cũ chỉ là hiển thị; thẻ Thu tiền đã cho thấy kết quả đúng.
      .catch(() => undefined);
  }, [path]);

  function backToJobs() {
    // Spec resale §11: ca kiểm định có màn phiếu xen giữa, lùi một bước sẽ rơi về phiếu đã nộp nên về thẳng
    // danh sách.
    if (job?.serviceDomain === 'INSPECTION') router.dismissTo('/technician/jobs');
    else if (router.canGoBack()) router.back();
    else router.replace('/technician/jobs');
  }

  async function transition(input: TechnicianJobTransition | 'decline') {
    if (requestInProgress.current || pending) return;
    if (job?.offerExpiresAt && Date.parse(job.offerExpiresAt) <= Date.now()) {
      setError('Đã hết hạn nhận việc.');
      return;
    }
    requestInProgress.current = true;
    const version = readVersion.current;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (input === 'decline') {
        if (!job?.offerExpiresAt) return;
        await api(path + '/decline', {
          method: 'PUT',
          body: { offerExpiresAt: job.offerExpiresAt },
        });
        if (!focused.current || version !== readVersion.current) return;
        setJob(null);
        setNotice('Đã từ chối công việc.');
        backToJobs();
        return;
      }
      const parsed = technicianJobTransitionSchema.safeParse(input);
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? 'Thao tác không hợp lệ.');
        return;
      }
      const update = jobProgressSchema.safeParse({
        ...parsed.data,
        expectedScheduledStart: job?.scheduledStart,
      });
      if (update.success) {
        if (user) await enqueueProgress(user.id, bookingId, update.data);
        return;
      }
      const response = technicianJobActionResponseSchema.parse(
        await api<unknown>(`${path}/status`, { method: 'PUT', body: parsed.data }),
      );
      void syncTracking(response);
      setReturning(false);
      setReason('');
      if (response.status === 'PENDING_DISPATCH' || response.status === 'CANCELLED') {
        setJob(null);
        setLoading(false);
        setNotice(response.status === 'CANCELLED' ? 'Đã báo khách vắng mặt.' : 'Đã trả công việc.');
        return;
      }
      setNotice('Đã cập nhật trạng thái công việc.');
      await load();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Không thể cập nhật trạng thái.';
      if (
        version !== readVersion.current ||
        !(failure instanceof ApiError) ||
        [0, 403, 404, 409].includes(failure.status) ||
        failure.status >= 500
      ) {
        setReturning(false);
        await load();
      }
      setError(message);
    } finally {
      requestInProgress.current = false;
      setSaving(false);
    }
  }

  async function finishInspection() {
    if (
      !complete ||
      !job ||
      job.warrantyRedo ||
      !canFinishInspection(job.status, onsite) ||
      requestInProgress.current ||
      pending
    )
      return;

    requestInProgress.current = true;
    setSaving(true);
    setConfirmingInspection(false);
    setError('');
    let finished = false;
    try {
      // HC-102 chuyển thẳng sang WORK_DONE. Dừng theo dõi như khi gửi báo cáo HC-54.
      await runJobAction(
        inspectionAttempt.current,
        async (idempotencyKey) => {
          await api(`/bookings/${encodeURIComponent(bookingId)}/finish-inspection`, {
            body: { checkedItems: checked },
            method: 'POST',
            idempotencyKey,
            ownerId: user?.id,
          });
          void syncTracking({ bookingId, status: 'WORK_DONE' });
        },
        async () => {
          const updated = await load();
          // Nếu mất phản hồi POST, kết quả đọc lại có thể xác nhận đã kết thúc kiểm tra.
          finished = updated?.status === 'WORK_DONE' || updated?.status === 'COMPLETED';
          if (finished && inspectionAttempt.current.key) {
            inspectionAttempt.current.key = undefined;
            void syncTracking({ bookingId, status: 'WORK_DONE' });
          }
        },
      );
    } catch (failure) {
      if (focused.current && !finished) {
        setError(
          failure instanceof ApiError
            ? failure.message
            : 'Không thể kết thúc kiểm tra. Vui lòng thử lại.',
        );
      }
    } finally {
      requestInProgress.current = false;
      setSaving(false);
    }
  }

  const actions = job && jobDetailActions(job, onsite);
  const next = actions?.next;
  // HC-118, docs/specs/luong-nghiep-vu.md mục 5.8: báo rõ ca miễn phí ngay khi KTV đến.
  const arrivedRedo = job?.status === 'ARRIVED' && job.warrantyRedo;
  const expired = job?.offerExpiresAt ? Date.parse(job.offerExpiresAt) <= Date.now() : false;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-100">
      <View className="border-b border-slate-200 bg-white px-4 py-2">
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={backToJobs}
          className="min-h-11 self-start flex-row items-center gap-2"
        >
          <ArrowLeft size={20} color="#0369a1" />
          <Text className="font-bold text-sky-700">Danh sách công việc</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerClassName="p-4 pb-8" keyboardShouldPersistTaps="handled">
        <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-5">
          <View className="flex-row items-center gap-3">
            <View className="h-10 w-10 items-center justify-center rounded-2xl bg-slate-100">
              <PlayCircle size={20} color="#334155" />
            </View>
            <Text className="text-lg font-bold text-slate-950">Thao tác công việc</Text>
          </View>

          {job && (
            <View className="rounded-2xl bg-slate-50 p-4">
              <JobSummary job={job} detail />
            </View>
          )}
          {job ? <ChatButton key={job.status} bookingId={bookingId} /> : null}
          {pending ? (
            <Text
              accessibilityLiveRegion="polite"
              className="rounded-xl bg-amber-50 p-3 text-amber-800"
            >
              Đang chờ đồng bộ. Ứng dụng sẽ tự gửi lại khi có mạng.
            </Text>
          ) : null}
          {job?.status === 'EN_ROUTE' && progress.failure?.id !== bookingId ? (
            <Text className="text-sm text-slate-600">
              Hệ thống tự báo đã đến khi bạn ở trong phạm vi 100 m quanh địa chỉ. Chỉ bấm nút bên
              dưới khi tín hiệu GPS yếu.
            </Text>
          ) : null}
          {progress.failure?.id === bookingId &&
          activeFailure(progress.failure, job ? [job] : []) ? (
            <Text accessibilityRole="alert" className="text-rose-700">
              {progress.failure.message}
            </Text>
          ) : null}
          {notice ? (
            <Text accessibilityLiveRegion="polite" className="text-sm text-emerald-700">
              {notice}
            </Text>
          ) : null}
          {error ? (
            <Text accessibilityRole="alert" className="text-sm text-rose-700">
              {error}
            </Text>
          ) : null}
          {loading || saving ? <ActivityIndicator color="#0284c7" /> : null}

          {!job && error && !loading && !saving ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void load()}
              className="min-h-11 justify-center"
            >
              <Text className="font-bold text-sky-700">Tải lại công việc</Text>
            </Pressable>
          ) : null}
          {expired ? <Text className="text-sm text-amber-700">Đã hết hạn nhận việc.</Text> : null}

          {arrivedRedo && (
            <>
              <Text className="rounded-xl bg-sky-50 p-3 text-sm text-sky-800">
                Ca bảo hành làm lại: miễn phí, không cần báo giá.
              </Text>
              <ArrivalContactPanel
                bookingId={bookingId}
                state={onsite}
                update={setOnsite}
                disabled={saving || pending}
              />
            </>
          )}
          {/* Spec resale §6.2: vẫn xử lý khách vắng khi đến ca kiểm định, không mở báo giá. */}
          {job?.status === 'ARRIVED' && job.serviceDomain === 'INSPECTION' && !arrivedRedo && (
            <ArrivalContactPanel
              bookingId={bookingId}
              state={onsite}
              update={setOnsite}
              disabled={saving || pending}
            />
          )}
          {job && actions?.showOnsite && (
            <OnsitePanel
              bookingId={bookingId}
              arrived={job.status === 'ARRIVED'}
              state={onsite}
              update={setOnsite}
              disabled={saving || pending}
            />
          )}
          {/* HC-122: hiện checklist ở mọi bước sắp báo xong, kể cả ca làm lại bảo hành vì báo cáo của ca đó cũng cần. */}
          {job &&
            (job.status === 'IN_PROGRESS' ||
              (actions?.showOnsite && canFinishInspection(job.status, onsite))) && (
              <JobChecklist bookingId={bookingId} busy={saving || pending} />
            )}
          {job && actions?.showOnsite && canFinishInspection(job.status, onsite) && (
            <View className="gap-3">
              <Text className="text-sm text-slate-700">
                Khách đã từ chối báo giá. Chỉ thu phí kiểm tra.
              </Text>
              {confirmingInspection && (
                <Text accessibilityLiveRegion="polite" className="text-sm text-slate-700">
                  Bạn muốn kết thúc kiểm tra và chuyển sang bước thu tiền?
                </Text>
              )}
              <Pressable
                accessibilityRole="button"
                disabled={!complete || saving || pending}
                onPress={() =>
                  confirmingInspection ? void finishInspection() : setConfirmingInspection(true)
                }
                className="min-h-11 items-center justify-center rounded-xl bg-sky-600 disabled:opacity-50"
              >
                <Text className="font-bold text-white">
                  {confirmingInspection ? 'Xác nhận kết thúc kiểm tra' : 'Kết thúc kiểm tra'}
                </Text>
              </Pressable>
              {confirmingInspection && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConfirmingInspection(false)}
                  className="min-h-11 items-center justify-center"
                >
                  <Text className="font-semibold text-slate-600">Quay lại</Text>
                </Pressable>
              )}
            </View>
          )}
          {/* Spec resale §11: phiếu kiểm định tách khỏi báo cáo hoàn thành chung. */}
          {actions?.showInspectionReport && (
            <Pressable
              accessibilityRole="button"
              disabled={saving || pending}
              onPress={() =>
                router.push({
                  pathname: '/technician/jobs/inspection/[bookingId]',
                  params: { bookingId },
                })
              }
              className="min-h-11 items-center justify-center rounded-xl bg-sky-600 disabled:opacity-50"
            >
              <Text className="font-bold text-white">Mở phiếu kiểm định</Text>
            </Pressable>
          )}
          {job?.status === 'IN_PROGRESS' && (
            <Pressable
              accessibilityRole="button"
              disabled={saving || pending}
              onPress={() =>
                router.navigate({ pathname: '/technician/reports', params: { bookingId } })
              }
              // Spec resale §11: ca kiểm định phải nộp phiếu trước, nên báo cáo là nút phụ.
              className={`min-h-11 items-center justify-center rounded-xl disabled:opacity-50 ${
                job.serviceDomain === 'INSPECTION' ? 'border border-sky-200 bg-white' : 'bg-sky-600'
              }`}
            >
              <Text
                className={`font-bold ${
                  job.serviceDomain === 'INSPECTION' ? 'text-sky-700' : 'text-white'
                }`}
              >
                Chụp ảnh và gửi báo cáo
              </Text>
            </Pressable>
          )}
          {actions?.showCollection && (
            <CollectionCard
              bookingId={bookingId}
              ownerId={user?.id}
              attempt={collectionAttempt}
              onPaid={onPaid}
            />
          )}
          {job?.status === 'OFFERED' && !expired ? (
            <OfferActions
              saving={saving}
              accept={() => void transition({ to: 'ASSIGNED' })}
              decline={() => void transition('decline')}
            />
          ) : next && !expired && !returning ? (
            <Pressable
              accessibilityRole="button"
              disabled={saving || pending}
              onPress={() => void transition({ to: next.to })}
              className="min-h-11 flex-row items-center justify-center gap-2 rounded-xl px-3 disabled:opacity-50 bg-sky-600"
            >
              <CheckCircle2 size={16} color="white" />
              <Text className="font-bold text-white">{next.label}</Text>
            </Pressable>
          ) : null}

          {job?.status === 'ASSIGNED' &&
            (returning ? (
              <View className="gap-3">
                <Text className="text-sm font-semibold text-slate-700">Lý do trả công việc</Text>
                <TextInput
                  accessibilityLabel="Lý do trả công việc"
                  value={reason}
                  onChangeText={setReason}
                  editable={!saving}
                  maxLength={500}
                  multiline
                  className="min-h-20 rounded-xl border border-slate-300 p-3 text-slate-950"
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={saving || !reason.trim()}
                  onPress={() => void transition({ to: 'PENDING_DISPATCH', reason })}
                  className="min-h-11 items-center justify-center rounded-xl bg-rose-700 disabled:opacity-50"
                >
                  <Text className="font-bold text-white">Xác nhận trả công việc</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={saving || pending}
                  onPress={() => setReturning(false)}
                  className="min-h-11 items-center justify-center"
                >
                  <Text className="font-semibold text-slate-600">Quay lại</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                disabled={saving || pending}
                onPress={() => setReturning(true)}
                className="min-h-11 items-center justify-center rounded-xl border border-rose-200"
              >
                <Text className="font-bold text-rose-700">Trả công việc</Text>
              </Pressable>
            ))}

          {job?.status === 'ARRIVED' && onsite?.canReportNoShow && (
            <Pressable
              accessibilityRole="button"
              disabled={saving || pending}
              onPress={() =>
                Alert.alert(
                  'Báo khách vắng mặt',
                  arrivedRedo
                    ? 'Hủy ca bảo hành vì khách vắng mặt?'
                    : 'Hủy công việc và tính phí hủy muộn cho khách?',
                  [
                    { text: 'Quay lại', style: 'cancel' },
                    {
                      text: 'Xác nhận',
                      style: 'destructive',
                      onPress: () =>
                        void transition({ to: 'CANCELLED', cancelReasonCode: 'CUSTOMER_NO_SHOW' }),
                    },
                  ],
                )
              }
              className="min-h-11 items-center justify-center rounded-xl border border-rose-200"
            >
              <Text className="font-bold text-rose-700">Khách vắng nhà</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
