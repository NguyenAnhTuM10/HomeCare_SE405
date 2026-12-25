// Màn phiếu kiểm định do chi tiết công việc và màn Báo cáo của KTV mở.
// Hiện mẫu tại lúc đặt và chỉ hiển thị kết luận từ server theo spec resale §6.2 và §11.
import { useAuth } from '@/auth/auth-context';
import { API_BASE_URL, ApiError, getAccessToken, onSessionChange } from '@/lib/api-client';
import {
  HOME_CATEGORY_LABELS,
  type InspectionGrade,
  type Onsite,
  type TechnicianInspection,
} from '@homecare/shared';
import { router, useFocusEffect } from 'expo-router';
import { ArrowLeft, Camera } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type ImageURISource,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Capture } from '../reports/capture';
import type { JobActionAttempt } from '../jobs/job-action';
import {
  readInspection,
  submitInspectionReport,
  uploadInspectionLabel,
  type InspectionSubmission,
} from './report-api';
import {
  buildInspectionReport,
  clearInspectionDraft,
  clearInspectionDrafts,
  getInspectionDraft,
  getRecheckTotal,
  groupInspectionItems,
  inspectionItemState,
  reportBlocker,
  saveInspectionDraft,
  saveRecheckTotal,
  skippedInspectionRepair,
  skipInspectionRepair,
  serialCode,
  type InspectionDraft,
} from './report-draft';

import { ChecklistGroup, NotePrivacyHint } from './checklist-group';
import { readOnsite } from './recheck-api';
import { clearRecheckDraft, clearRecheckDrafts } from './recheck-draft';
import { RecheckForm } from './recheck-form';
import { RepairPanel } from './repair-panel';
import { completionBlocker, repairStep } from './repair-step';

export { readInspection } from './report-api';

const gradeLabels: Record<InspectionGrade, string> = {
  GOOD: 'Đạt',
  FAIR: 'Đạt, có lỗi ngoại hình',
  FAILED: 'Không đạt',
  INCONCLUSIVE: 'Chưa kết luận được',
};
const gradeTones = {
  GOOD: 'border-emerald-200 bg-emerald-50',
  FAIR: 'border-emerald-200 bg-emerald-50',
  FAILED: 'border-rose-200 bg-rose-50',
  INCONCLUSIVE: 'border-amber-200 bg-amber-50',
} satisfies Record<InspectionGrade, string>;
const missingLabels = {
  description: 'Thiếu mô tả lỗi',
  reason: 'Thiếu lý do chưa kiểm được',
  serial: 'Thiếu serial',
};
const primaryButton = 'min-h-11 items-center justify-center rounded-xl bg-sky-600 px-3 py-2';

// §6.2: bản nháp có thể chứa serial, nên xóa bộ nhớ khi phiên đăng nhập kết thúc.
onSessionChange((user) => {
  if (!user) {
    clearInspectionDrafts();
    clearRecheckDrafts();
  }
});

export default function TechnicianInspectionScreen({ bookingId }: { bookingId: string }) {
  const { user } = useAuth();
  if (!user) return null;
  return <InspectionForm key={user.id + ':' + bookingId} ownerId={user.id} bookingId={bookingId} />;
}

function InspectionForm({ bookingId, ownerId }: { bookingId: string; ownerId: string }) {
  const [inspection, setInspection] = useState<TechnicianInspection>();
  const [draft, setDraft] = useState(() => getInspectionDraft(ownerId, bookingId));
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState('Đang tải phiếu kiểm định…');
  const [capture, setCapture] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<ImageURISource | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [submitted, setSubmitted] = useState<InspectionSubmission>();
  const [rechecked, setRechecked] = useState<InspectionSubmission>();
  const [skipped, setSkipped] = useState(() => skippedInspectionRepair(ownerId, bookingId));
  const [quoteRevision, refreshQuote] = useState(0);
  const attempt = useRef<JobActionAttempt>({ busy: false });
  const uploaded = useRef<{ uri: string; key: string } | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoading(retry ? 'Đang tải lại phiếu kiểm định…' : 'Đang tải phiếu kiểm định…');
      setError('');
      setDraft(getInspectionDraft(ownerId, bookingId));
      // §6.2: luôn lấy mẫu đã chốt và kiểm tra xem phiếu đã nộp ở nơi khác chưa.
      void readInspection(bookingId, ownerId)
        .then((data) => {
          if (!active) return;
          setInspection(data);
          if (data.report) clearInspectionDraft(ownerId, bookingId);
          if (data.recheck) clearRecheckDraft(ownerId, bookingId);
        })
        .catch((failure: unknown) => {
          if (active) {
            setInspection(undefined);
            setError(
              failure instanceof ApiError ? failure.message : 'Không thể tải phiếu kiểm định.',
            );
          }
        })
        .finally(() => {
          if (active) setLoading('');
        });
      return () => {
        active = false;
      };
    }, [bookingId, ownerId, retry]),
  );

  function update(next: InspectionDraft) {
    // §6.2: giữ nội dung khi đóng màn. Đổi nội dung thì dùng khóa nộp mới khi thử lại.
    if (attempt.current.busy) return;
    attempt.current.key = undefined;
    setDraft(next);
    saveInspectionDraft(ownerId, bookingId, next);
  }

  const items = inspection?.checklist ?? [];
  const blocker = reportBlocker(items, draft);
  const grade = inspection?.report?.grade ?? submitted?.grade;
  const recheckGrade = inspection?.recheck?.grade ?? rechecked?.grade;
  const recheckTotal = recheckGrade
    ? (rechecked?.total ?? getRecheckTotal(ownerId, bookingId))
    : undefined;
  const { onsite, reconnecting } = useInspectionOnsite(
    bookingId,
    ownerId,
    !!inspection?.report && !loading,
    quoteRevision,
  );
  const quote = onsite?.quote ?? null;
  const serverStep = inspection?.report && onsite ? repairStep(inspection, quote) : undefined;
  const step = rechecked || (serverStep === 'offer' && skipped) ? 'done' : serverStep;
  const canContinue = step && step !== 'offer' && completionBlocker(step) === null;
  // §6.2: ảnh nhãn là yêu cầu riêng của phiếu, không thuộc nhóm kiểm tra nào.
  const missingByCode = new Map<string, string>();
  for (const { code } of items) {
    const state = inspectionItemState(code, draft);
    if (state) missingByCode.set(code, state === 'answer' ? '' : missingLabels[state]);
  }
  const missingCount = missingByCode.size + (draft.labelPhotoUri ? 0 : 1);
  const showForm = inspection && !loading && !grade;

  async function submit() {
    if (loading || blocker || grade || attempt.current.busy) return;
    setSaving(true);
    setError('');
    try {
      // §6.2: giữ cùng khóa ảnh và khóa nộp nếu thử lại sau phản hồi mạng chưa rõ.
      const result = await submitInspectionReport(bookingId, ownerId, attempt.current, async () => {
        if (uploaded.current?.uri !== draft.labelPhotoUri) {
          const key = await uploadInspectionLabel(bookingId, ownerId, draft.labelPhotoUri);
          uploaded.current = { uri: draft.labelPhotoUri, key };
        }
        return buildInspectionReport(items, draft, uploaded.current.key);
      });
      if (result) {
        setSubmitted(result);
        clearInspectionDraft(ownerId, bookingId);
        setRetry((value) => value + 1);
      }
    } catch (failure) {
      setError(
        failure instanceof ApiError ? failure.message : 'Không thể nộp phiếu. Vui lòng thử lại.',
      );
    } finally {
      setSaving(false);
    }
  }

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: '/technician/jobs/[bookingId]', params: { bookingId } });
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View className="border-b border-slate-200 bg-white px-4 py-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quay lại"
            disabled={saving}
            onPress={back}
            className="min-h-11 self-start flex-row items-center gap-2 disabled:opacity-50"
          >
            <ArrowLeft size={20} color="#0369a1" />
            <Text className="font-bold text-sky-700">Quay lại</Text>
          </Pressable>
        </View>
        <ScrollView
          key={grade ? 'result' : 'form'}
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 p-4"
        >
          <Text accessibilityRole="header" className="text-2xl font-bold text-slate-900">
            Phiếu kiểm định
          </Text>
          {error && !showForm ? (
            <Text accessibilityRole="alert" className="text-rose-700">
              {error}
            </Text>
          ) : null}
          {loading ? <ActivityIndicator accessibilityLabel={loading} color="#0284c7" /> : null}
          {showForm && !items.length ? (
            <Text className="text-sm text-slate-500">{blocker}</Text>
          ) : null}
          {!loading && (!inspection || (!grade && !items.length)) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Thử lại"
              onPress={() => setRetry((value) => value + 1)}
              className="min-h-11 items-center justify-center rounded-xl bg-white"
            >
              <Text className="font-bold text-sky-700">Thử lại</Text>
            </Pressable>
          ) : null}
          {grade ? (
            <View
              className={`gap-2 rounded-3xl border p-4 ${gradeTones[grade]}`}
              accessibilityLiveRegion="polite"
            >
              <Text className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Đã nộp phiếu kiểm định
              </Text>
              <Text className="text-lg font-bold text-slate-950">
                Kết luận: {gradeLabels[grade]}
              </Text>
              {submitted?.total !== undefined && !recheckGrade ? (
                <Text className="font-semibold text-slate-900">
                  Tổng tiền: {submitted.total.toLocaleString('vi-VN')} đ
                </Text>
              ) : null}
            </View>
          ) : null}
          {inspection ? (
            <View className="gap-2 rounded-3xl border border-slate-200 bg-white p-4">
              <Text className="text-lg font-bold text-slate-950">
                {HOME_CATEGORY_LABELS[inspection.item.category]} · {inspection.item.brand}{' '}
                {inspection.item.model}
              </Text>
              {inspection.item.purchaseYear ? (
                <Text className="text-sm text-slate-500">
                  Năm mua: {inspection.item.purchaseYear}
                </Text>
              ) : null}
              <Text className="text-sm text-slate-500">
                Hóa đơn: {inspection.item.hasInvoice ? 'Có' : 'Không'}
              </Text>
              {inspection.item.warrantyUntil ? (
                <Text className="text-sm text-slate-500">
                  Bảo hành đến: {inspection.item.warrantyUntil.split('-').reverse().join('/')}
                </Text>
              ) : null}
              {inspection.item.photos.length ? (
                <View className="gap-2 pt-2">
                  <Text className="font-semibold text-slate-900">Ảnh máy của người bán</Text>
                  <View className="flex-row flex-wrap gap-3">
                    {inspection.item.photos.map((photoId, index) => {
                      // §6.2: ảnh từ bản chụp lúc đặt chỉ đọc qua API có Bearer token của phiên.
                      const token = getAccessToken();
                      const source = {
                        uri: `${API_BASE_URL}/resale/media/inspection/${encodeURIComponent(bookingId)}/${encodeURIComponent(photoId)}`,
                        headers: token ? { Authorization: 'Bearer ' + token } : undefined,
                      };
                      return (
                        <Pressable
                          key={photoId}
                          accessibilityRole="button"
                          accessibilityLabel={`Xem ảnh máy ${index + 1}`}
                          onPress={() => setPhotoPreview(source)}
                        >
                          <Image className="h-24 w-24 rounded-xl bg-slate-200" source={source} />
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}
          {inspection?.report && !loading && !onsite && !reconnecting ? (
            <ActivityIndicator accessibilityLabel="Đang tải trạng thái sửa" color="#0284c7" />
          ) : null}
          {reconnecting ? (
            <Text accessibilityLiveRegion="polite" className="text-rose-700">
              Chưa cập nhật được trạng thái. Đang thử lại…
            </Text>
          ) : null}
          {inspection && step ? (
            <RepairPanel
              bookingId={bookingId}
              // Chỉ máy cần kiểm định mới tới màn này.
              category={inspection.item.category as 'WASHER' | 'FRIDGE'}
              step={step}
              quote={quote}
              disabled={reconnecting}
              onSent={() => refreshQuote((value) => value + 1)}
              onSkip={() => {
                skipInspectionRepair(ownerId, bookingId);
                setSkipped(true);
              }}
            />
          ) : null}
          {step === 'recheck' && inspection ? (
            <RecheckForm
              bookingId={bookingId}
              ownerId={ownerId}
              checklist={inspection.checklist}
              onSubmitted={(result) => {
                if (result.total !== undefined) saveRecheckTotal(ownerId, bookingId, result.total);
                setRechecked(result);
              }}
            />
          ) : null}
          {recheckGrade ? (
            <View
              className={`gap-2 rounded-3xl border p-4 ${gradeTones[recheckGrade]}`}
              accessibilityLiveRegion="polite"
            >
              <Text className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Đã nộp phiếu kiểm lại
              </Text>
              <Text className="text-lg font-bold text-slate-950">
                Kết luận: {gradeLabels[recheckGrade]}
              </Text>
              {recheckTotal !== undefined ? (
                <Text className="font-semibold text-slate-900">
                  Tổng tiền: {recheckTotal.toLocaleString('vi-VN')} đ
                </Text>
              ) : null}
            </View>
          ) : null}
          {showForm && items.length ? (
            <>
              <NotePrivacyHint />
              {groupInspectionItems(items).map(({ prefix, title, items: groupItems }) => (
                <ChecklistGroup
                  key={prefix}
                  title={title}
                  items={groupItems}
                  answers={draft.answers}
                  missing={missingByCode}
                  disabled={saving}
                  onAnswer={(code, answer) =>
                    update({ ...draft, answers: { ...draft.answers, [code]: answer } })
                  }
                  extra={(code) =>
                    code === serialCode && draft.answers[code]?.answer === 'OK' ? (
                      <TextInput
                        accessibilityLabel="Serial trên nhãn máy"
                        editable={!saving}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        maxLength={100}
                        placeholder="Serial trên nhãn máy"
                        value={draft.serial}
                        onChangeText={(serial) => update({ ...draft, serial })}
                        className="min-h-11 rounded-xl border border-slate-300 px-3 py-2 text-slate-950"
                      />
                    ) : null
                  }
                />
              ))}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  draft.labelPhotoUri ? 'Chụp lại ảnh nhãn máy' : 'Chụp ảnh nhãn máy'
                }
                disabled={saving}
                onPress={() => setCapture(true)}
                className="items-center gap-2 rounded-2xl border border-dashed border-sky-400 bg-white p-4"
              >
                <Text className="font-semibold text-slate-900">Ảnh nhãn máy (bắt buộc)</Text>
                {draft.labelPhotoUri ? (
                  <Image
                    source={{ uri: draft.labelPhotoUri }}
                    className="h-40 w-full rounded-xl"
                    resizeMode="contain"
                  />
                ) : (
                  <View className="h-10 w-10 items-center justify-center rounded-2xl bg-sky-50">
                    <Camera color="#0284c7" size={20} />
                  </View>
                )}
                <Text className="font-semibold text-sky-700">
                  {draft.labelPhotoUri ? 'Chụp lại' : 'Chụp ảnh'}
                </Text>
                {!draft.labelPhotoUri ? (
                  <Text className="text-sm text-amber-800">Thiếu ảnh nhãn máy</Text>
                ) : null}
              </Pressable>
              {capture ? (
                <Capture
                  title="Ảnh nhãn máy"
                  close={(uri) => {
                    if (uri) update({ ...draft, labelPhotoUri: uri });
                    setCapture(false);
                  }}
                />
              ) : null}
            </>
          ) : null}
        </ScrollView>
        {/* §11: thanh thao tác nằm ngoài vùng cuộn và đi lên cùng bàn phím. */}
        {(canContinue && !loading && !reconnecting) || showForm ? (
          <SafeAreaView edges={['bottom']} className="border-t border-slate-200 bg-white">
            {/* Nút nộp nằm ngoài vùng cuộn, nên lỗi phải ở ngay cạnh nút; để đầu trang thì KTV đang ở cuối phiếu không thấy. */}
            {error && showForm ? (
              <Text accessibilityRole="alert" className="px-4 pt-2 text-sm text-rose-700">
                {error}
              </Text>
            ) : null}
            <View className="flex-row items-center justify-end gap-3 px-4 py-2">
              {canContinue ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Sang báo cáo hoàn thành"
                  className={`${primaryButton} flex-1`}
                  onPress={() =>
                    router.navigate({ pathname: '/technician/reports', params: { bookingId } })
                  }
                >
                  <Text className="text-center font-bold text-white">Sang báo cáo hoàn thành</Text>
                </Pressable>
              ) : (
                <>
                  {items.length && missingCount ? (
                    <Text
                      accessibilityLiveRegion="polite"
                      className="flex-1 text-sm font-semibold text-amber-800"
                    >
                      Còn thiếu {missingCount} mục
                    </Text>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={saving ? 'Đang nộp…' : 'Nộp phiếu kiểm định'}
                    disabled={saving || !!blocker}
                    onPress={() => void submit()}
                    className={`${primaryButton} flex-1 disabled:opacity-50`}
                  >
                    <Text className="text-center font-bold text-white">
                      {saving ? 'Đang nộp…' : 'Nộp phiếu kiểm định'}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          </SafeAreaView>
        ) : null}
      </KeyboardAvoidingView>
      {photoPreview ? (
        <Modal onRequestClose={() => setPhotoPreview(null)}>
          <SafeAreaView className="flex-1 bg-black">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đóng ảnh máy"
              className="min-h-11 self-end justify-center px-4"
              onPress={() => setPhotoPreview(null)}
            >
              <Text className="font-semibold text-white">Đóng</Text>
            </Pressable>
            <Image className="flex-1" resizeMode="contain" source={photoPreview} />
          </SafeAreaView>
        </Modal>
      ) : null}
    </SafeAreaView>
  );
}

function useInspectionOnsite(
  bookingId: string,
  ownerId: string,
  enabled: boolean,
  revision: number,
) {
  const [state, setState] = useState<{ data: Onsite; revision: number }>();
  const [reconnecting, setReconnecting] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      setState(undefined);
      setReconnecting(false);

      async function read(waiting?: string) {
        try {
          const data = await readOnsite(bookingId, ownerId, waiting);
          if (!active) return;
          setState({ data, revision });
          setReconnecting(false);
          if (data.quote?.approved === null) {
            // §6.2: chờ quyết định ở server, kể cả khi đồng hồ đã về 0.
            const id = data.quote.id;
            timer = setTimeout(() => void read(id), 300);
          }
        } catch {
          if (!active) return;
          setReconnecting(true);
          timer = setTimeout(() => void read(waiting), 10000);
        }
      }
      void read();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, [bookingId, enabled, ownerId, revision]),
  );

  return { onsite: state?.revision === revision && enabled ? state.data : undefined, reconnecting };
}
