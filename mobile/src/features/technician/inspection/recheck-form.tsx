/**
 * Phiếu kiểm lại sau khi sửa: các mục an toàn, vận hành và ảnh sau sửa (spec resale mục 6.2).
 */
import { ApiError } from '@/lib/api-client';
import { RECHECK_PHOTOS_MAX, type TechnicianInspection } from '@homecare/shared';
import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import type { JobActionAttempt } from '../jobs/job-action';
import { Capture } from '../reports/capture';
import { ChecklistGroup, NotePrivacyHint } from './checklist-group';
import { submitRecheck } from './recheck-api';
import {
  buildRecheck,
  clearRecheckDraft,
  getRecheckDraft,
  recheckBlocker,
  recheckItems,
  saveRecheckDraft,
  type RecheckDraft,
} from './recheck-draft';
import { uploadInspectionLabel, type InspectionSubmission } from './report-api';
import { groupInspectionItems, inspectionItemState } from './report-draft';

// §6.2: giữ lần nộp và ảnh đã tải khi mở lại cùng nháp; xóa nháp thì bộ nhớ đệm tự được thu hồi.
const submissions = new WeakMap<
  RecheckDraft,
  { attempt: JobActionAttempt; uploads: Map<string, string> }
>();

/**
 * Yêu cầu:
 * - Dùng `ChecklistGroup`, `Capture`; ảnh từ 1 tới `RECHECK_PHOTOS_MAX`, xóa từng ảnh được.
 * - Nháp lưu mỗi lần đổi, mở lại màn còn nguyên. Đổi nội dung thì dùng khóa nộp mới; thử lại cùng nội dung giữ khóa cũ và
 *   không tải lại ảnh đã tải.
 * - Nút "Nộp phiếu kiểm lại" khóa khi còn thiếu và nói rõ thiếu gì. Trước nút ghi "Không đạt thì tiền sửa không được tính".
 * - Nộp xong gọi `onSubmitted`; màn cha hiện kết luận và tổng tiền mới.
 */
export function RecheckForm({
  bookingId,
  ownerId,
  checklist,
  onSubmitted,
}: {
  bookingId: string;
  ownerId: string;
  checklist: TechnicianInspection['checklist'];
  onSubmitted: (result: InspectionSubmission) => void;
}) {
  const [draft, setDraft] = useState(() => getRecheckDraft(ownerId, bookingId));
  const [capture, setCapture] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const items = recheckItems(checklist);
  const blocker = recheckBlocker(items, draft);
  const missing = new Map<string, string>();
  for (const { code } of items) {
    const state = inspectionItemState(code, { ...draft, serial: '', labelPhotoUri: '' });
    if (state === 'answer') missing.set(code, '');
    if (state === 'description') missing.set(code, 'Thiếu mô tả lỗi');
    if (state === 'reason') missing.set(code, 'Thiếu lý do chưa kiểm được');
  }

  function update(next: RecheckDraft) {
    const current = submissions.get(draft);
    if (current?.attempt.busy) return;
    if (current) {
      // §6.2: nội dung mới dùng khóa mới, ảnh còn trong nháp vẫn dùng khóa ảnh đã tải.
      const uploads = new Map(current.uploads);
      for (const uri of uploads.keys()) {
        if (!next.photoUris.includes(uri)) uploads.delete(uri);
      }
      submissions.set(next, { attempt: { busy: false }, uploads });
    }
    saveRecheckDraft(ownerId, bookingId, next);
    setDraft(next);
  }

  async function submit() {
    if (blocker) return;
    let submission = submissions.get(draft);
    if (!submission) {
      submission = { attempt: { busy: false }, uploads: new Map() };
      submissions.set(draft, submission);
    }
    const { attempt, uploads } = submission;
    if (attempt.busy) return;
    setSaving(true);
    setError('');
    try {
      const result = await submitRecheck(bookingId, ownerId, attempt, async () => {
        const photoKeys: string[] = [];
        for (const uri of draft.photoUris) {
          let key = uploads.get(uri);
          if (!key) {
            key = await uploadInspectionLabel(bookingId, ownerId, uri);
            uploads.set(uri, key);
          }
          photoKeys.push(key);
        }
        return buildRecheck(items, draft, photoKeys);
      });
      if (result) {
        clearRecheckDraft(ownerId, bookingId);
        onSubmitted(result);
      }
    } catch (failure) {
      setError(
        failure instanceof ApiError
          ? failure.message
          : 'Không thể nộp phiếu kiểm lại. Vui lòng thử lại.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <View className="gap-4">
      <Text accessibilityRole="header" className="text-lg font-bold text-slate-950">
        Phiếu kiểm lại
      </Text>
      <NotePrivacyHint />
      {groupInspectionItems(items)
        .filter((group) => group.items.length > 0)
        .map((group) => (
          <ChecklistGroup
            key={group.prefix}
            title={group.title}
            items={group.items}
            answers={draft.answers}
            missing={missing}
            disabled={saving}
            onAnswer={(code, answer) =>
              update({ ...draft, answers: { ...draft.answers, [code]: answer } })
            }
          />
        ))}
      <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
        <Text className="font-semibold text-slate-900">
          Ảnh sau sửa ({draft.photoUris.length}/{RECHECK_PHOTOS_MAX})
        </Text>
        <View className="flex-row flex-wrap gap-3">
          {draft.photoUris.map((uri, index) => (
            <View key={uri} className="gap-1">
              <Image
                accessibilityLabel={'Ảnh sau sửa ' + (index + 1)}
                className="h-24 w-24 rounded-xl bg-slate-200"
                source={{ uri }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={'Xóa ảnh ' + (index + 1)}
                className="min-h-11 items-center justify-center"
                disabled={saving}
                onPress={() =>
                  update({ ...draft, photoUris: draft.photoUris.filter((photo) => photo !== uri) })
                }
              >
                <Text className="font-bold text-rose-700">Xóa ảnh</Text>
              </Pressable>
            </View>
          ))}
        </View>
        {draft.photoUris.length < RECHECK_PHOTOS_MAX ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Chụp ảnh sau sửa"
            className="min-h-11 items-center justify-center rounded-xl border border-sky-300"
            disabled={saving}
            onPress={() => setCapture(true)}
          >
            <Text className="font-bold text-sky-700">Chụp ảnh sau sửa</Text>
          </Pressable>
        ) : null}
        {capture ? (
          <Capture
            title="Ảnh sau sửa"
            close={(uri) => {
              if (uri && !draft.photoUris.includes(uri)) {
                update({ ...draft, photoUris: [...draft.photoUris, uri] });
              }
              setCapture(false);
            }}
          />
        ) : null}
        {blocker ? (
          <Text accessibilityLiveRegion="polite" className="text-amber-800">
            {blocker}
          </Text>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" className="text-rose-700">
            {error}
          </Text>
        ) : null}
        <Text className="font-semibold text-slate-900">Không đạt thì tiền sửa không được tính</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Nộp phiếu kiểm lại"
          className="min-h-11 items-center justify-center rounded-xl bg-sky-600 px-3 disabled:opacity-50"
          disabled={saving || !!blocker}
          onPress={() => void submit()}
        >
          <Text className="font-bold text-white">
            {saving ? 'Đang nộp…' : 'Nộp phiếu kiểm lại'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
