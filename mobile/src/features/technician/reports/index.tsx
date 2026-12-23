// Màn báo cáo hoàn thành nhận công việc từ tab Báo cáo hoặc chi tiết công việc KTV.
// Spec resale §6.2: ca kiểm định cần phiếu trước khi báo cáo hoàn thành.
import { useAuth } from '@/auth/auth-context';
import { JobChecklist, useChecklist } from '../checklist';
import { readInspection } from '../inspection/report-api';
import { readOnsite } from '../inspection/recheck-api';
import { repairStep } from '../inspection/repair-step';
import {
  requiredJobChecklist as tasks,
  technicianJobSchema,
  type TechnicianJob,
} from '@homecare/shared';
import { Link, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { Camera } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError } from '@/lib/api-client';
import { Capture } from './capture';
import {
  findReportJob,
  inspectionCompletionBlocker,
  missingReportParts,
  submitReport,
  type InspectionCompletionState,
  type Phase,
  type Photos,
} from './report';
import { syncTracking } from '@/lib/location';

const labels = { before: 'Trước khi làm', after: 'Sau khi làm' };

function message(e: unknown) {
  return e instanceof ApiError ? e.message : 'Có lỗi xảy ra. Vui lòng thử lại.';
}

export default function TechnicianReportsScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId?: string }>();
  const navigation = useNavigation<{ setParams: (params: { bookingId?: string }) => void }>();
  const [jobs, setJobs] = useState<TechnicianJob[]>([]);
  const [selected, select] = useState<TechnicianJob>();
  const [status, setStatus] = useState('');
  const [reload, refresh] = useState(0);

  // HC-54: ảnh "Trước khi làm" không chụp lại được khi việc đã bắt đầu, nên bản nháp giữ theo từng
  // công việc: đổi tab hay mở báo cáo của việc khác đều không làm mất. Chỉ xóa khi báo cáo đã gửi.
  const drafts = useRef(new Map<string, ReportDraft>());
  const sentId = useRef('');
  useFocusEffect(
    useCallback(() => {
      return () => {
        // Đúng công việc vừa gửi mới được dọn khỏi màn, tránh đóng nhầm biểu mẫu của việc khác.
        select((current) => (current?.id === sentId.current ? undefined : current));
        navigation.setParams({ bookingId: undefined });
      };
    }, [navigation]),
  );

  useFocusEffect(
    useCallback(() => {
      // Mở từ chi tiết một công việc khác thì chuyển sang công việc đó; cùng công việc thì giữ biểu mẫu.
      if (selected && (!bookingId || bookingId === selected.id)) return;
      let active = true;
      setJobs([]);
      setStatus(reload ? 'Đang cập nhật…' : 'Đang tải công việc…');
      api<unknown>('/technician/jobs?status=IN_PROGRESS&limit=50')
        .then((result) => {
          if (!active) return;
          const data = technicianJobSchema.array().parse(result);
          setJobs(data);
          setStatus(
            data.length ? 'Chọn công việc đang thực hiện' : 'Chưa có công việc đang thực hiện.',
          );
          // HC-54: chỉ mở từ danh sách đang thực hiện của KTV. Dùng tham số một lần.
          if (bookingId) {
            // Không thấy công việc (đã gửi, đã đổi thợ) thì giữ biểu mẫu đang mở.
            const target = findReportJob(data, bookingId);
            if (target) select(target);
            navigation.setParams({ bookingId: undefined });
          }
        })
        .catch((e) => {
          if (active) setStatus(message(e));
        });
      return () => {
        active = false;
      };
    }, [selected, reload, bookingId, navigation]),
  );
  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 16 }}
      >
        <Text className="text-2xl font-bold text-slate-900">Báo cáo hoàn thành</Text>
        {selected ? (
          <ReportForm
            key={selected.id}
            job={selected}
            back={() => select(undefined)}
            draft={drafts.current.get(selected.id)}
            onDraft={(draft) => drafts.current.set(selected.id, draft)}
            onSent={() => {
              sentId.current = selected.id;
              drafts.current.delete(selected.id);
            }}
          />
        ) : (
          <>
            <Text className="text-slate-600">{status}</Text>
            {jobs.map((job) => (
              <Pressable
                key={job.id}
                onPress={() => select(job)}
                className="rounded-2xl border border-slate-200 bg-white p-4"
              >
                <Text className="font-bold text-sky-700">{job.code}</Text>
                <Text className="mt-1 text-lg font-semibold">{job.serviceName}</Text>
                <Text>
                  {[job.customer.fullName, job.customer.ward, job.customer.district]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </Pressable>
            ))}
            <Pressable onPress={() => refresh((n) => n + 1)}>
              <Text className="p-3 text-center font-bold text-sky-700">Tải lại</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

type ReportDraft = { photos: Photos; note: string };

function ReportForm({
  job,
  back,
  draft,
  onDraft,
  onSent,
}: {
  job: TechnicianJob;
  back: () => void;
  draft?: ReportDraft;
  onDraft: (draft: ReportDraft) => void;
  onSent: () => void;
}) {
  const { user } = useAuth();
  const ownerId = user?.id;
  const requiresInspection = job.serviceDomain === 'INSPECTION';
  const [inspectionState, setInspectionState] = useState<InspectionCompletionState>('checking');
  const [inspectionRetry, retryInspection] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (!requiresInspection || !ownerId) return;
      let active = true;
      // Spec resale §6.2: kiểm lại khi quay về từ phiếu, khóa gửi nếu chưa xác nhận được.
      setInspectionState(inspectionRetry ? 'retrying' : 'checking');
      void readInspection(job.id, ownerId)
        .then(async (inspection) => {
          if (!active) return;
          const onsite = inspection.report ? await readOnsite(job.id, ownerId) : null;
          if (!active) return;
          const step = repairStep(inspection, onsite?.quote ?? null);
          if (step === 'report') setInspectionState('missing');
          else if (step === 'waiting' || step === 'recheck') setInspectionState(step);
          else setInspectionState('submitted');
        })
        .catch(() => {
          if (active) setInspectionState('error');
        });
      return () => {
        active = false;
      };
    }, [inspectionRetry, job.id, ownerId, requiresInspection]),
  );
  const inspectionBlocker = inspectionCompletionBlocker(requiresInspection, inspectionState);

  const [photos, setPhotos] = useState<Photos>(draft?.photos ?? { before: '', after: '' });
  const [phase, open] = useState<Phase>();
  const { checked, tick } = useChecklist(job.id);
  const [note, edit] = useState(draft?.note ?? '');
  // Lưu ngay tại chỗ người dùng thao tác, không dùng effect để lần gửi xong không ghi nháp trở lại.
  const save = (change: Partial<ReportDraft>) => onDraft({ photos, note, ...change });
  const [busy, lock] = useState(false);
  const [error, fail] = useState('');
  const [done, finish] = useState(false);
  const sending = useRef(false);
  const missing = missingReportParts(photos, checked.length, tasks.length);

  async function send() {
    // HC-54: khóa ngay để tránh tải ảnh và gửi báo cáo hai lần trước khi nút bị tắt.
    if (sending.current || inspectionBlocker) return;
    sending.current = true;
    lock(true);
    fail('');
    try {
      // HC-118, docs/specs/luong-nghiep-vu.md mục 5.8: dừng theo dõi theo trạng thái server trả về.
      const report = await submitReport(job.id, photos, note, checked);
      tick([]);
      void syncTracking({ bookingId: report.bookingId, status: report.status });
      finish(true);
      onSent();
    } catch (e) {
      fail(message(e));
    } finally {
      sending.current = false;
      lock(false);
    }
  }
  if (done)
    return (
      <View className="rounded-2xl bg-emerald-50 p-5">
        <Text className="text-lg font-bold text-emerald-800">Đã gửi báo cáo {job.code}</Text>
        <Link
          href={{ pathname: '/technician/jobs/[bookingId]', params: { bookingId: job.id } }}
          asChild
        >
          <Pressable
            accessibilityRole="button"
            className="mt-4 min-h-11 items-center justify-center rounded-xl bg-sky-600"
          >
            <Text className="font-bold text-white">Thu tiền</Text>
          </Pressable>
        </Link>
        <Pressable
          accessibilityRole="button"
          onPress={back}
          className="min-h-11 items-center justify-center"
        >
          <Text className="font-semibold text-sky-700">Về danh sách</Text>
        </Pressable>
      </View>
    );
  return (
    <>
      <View className="rounded-2xl bg-white p-4">
        <Text className="font-bold text-sky-900">
          {job.code} · {job.serviceName}
        </Text>
        <Text className="mt-2 text-slate-600">
          {[
            job.customer.fullName,
            job.customer.address?.line1,
            job.customer.ward,
            job.customer.district,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <Pressable disabled={busy} onPress={back}>
          <Text className="mt-2 text-sky-700">Đổi công việc</Text>
        </Pressable>
      </View>
      <Text className="text-lg font-bold">Ảnh hiện trường</Text>
      <View className="flex-row gap-3">
        {(['before', 'after'] as const).map((p) => (
          <Pressable
            key={p}
            disabled={busy}
            onPress={() => open(p)}
            className="flex-1 items-center gap-2 rounded-2xl border border-dashed border-sky-400 bg-white p-3"
          >
            <Text className="font-semibold">{labels[p]}</Text>
            {photos[p] ? (
              <Image source={{ uri: photos[p] }} className="h-28 w-full rounded-xl" />
            ) : (
              <View className="h-28 justify-center">
                <Camera color="#0284c7" size={32} />
              </View>
            )}
            <Text className="font-semibold text-sky-700">
              {photos[p] ? 'Chụp lại' : 'Chụp ảnh'}
            </Text>
          </Pressable>
        ))}
      </View>
      {phase && (
        <Capture
          title={labels[phase]}
          close={(uri) => {
            if (uri) {
              const next = { ...photos, [phase]: uri };
              setPhotos(next);
              save({ photos: next });
            }
            open(undefined);
          }}
        />
      )}
      <Text className="font-semibold">Ghi chú công việc</Text>
      <TextInput
        editable={!busy}
        value={note}
        onChangeText={(text) => {
          edit(text);
          save({ note: text });
        }}
        multiline
        maxLength={2000}
        textAlignVertical="top"
        placeholder="Ghi chú công việc (không bắt buộc)"
        className="min-h-24 rounded-xl border border-slate-200 bg-white p-4"
      />
      <JobChecklist bookingId={job.id} busy={busy} />

      {inspectionBlocker && (
        <View className="gap-2 rounded-2xl bg-sky-50 p-4">
          <Text accessibilityLiveRegion="polite" className="text-sky-900">
            {inspectionBlocker}
          </Text>
          <Link
            push
            href={{
              pathname: '/technician/jobs/inspection/[bookingId]',
              params: { bookingId: job.id },
            }}
            asChild
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mở phiếu kiểm định"
              className="min-h-11 justify-center"
            >
              <Text className="font-bold text-sky-700">Mở phiếu kiểm định</Text>
            </Pressable>
          </Link>
          {inspectionState === 'error' && (
            <Pressable
              accessibilityRole="button"
              onPress={() => retryInspection((value) => value + 1)}
              className="min-h-11 justify-center"
            >
              <Text className="font-bold text-sky-700">Kiểm tra lại</Text>
            </Pressable>
          )}
        </View>
      )}
      {!!error && <Text className="text-red-700">{error}</Text>}
      {/* Nút bị khóa khi còn thiếu, nên phải nói thiếu gì để thợ không bấm mãi mà không hiểu. */}
      {missing.length > 0 && (
        <Text accessibilityLiveRegion="polite" className="text-sm text-slate-600">
          Còn thiếu: {missing.join(', ')}.
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={busy || !!inspectionBlocker || missing.length > 0}
        onPress={send}
        className="rounded-2xl bg-slate-950 p-4 disabled:opacity-40"
      >
        <Text className="text-center font-bold text-white">
          {busy ? 'Đang gửi…' : 'Xác nhận hoàn thành'}
        </Text>
      </Pressable>
    </>
  );
}
