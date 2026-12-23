/**
 * Một nhóm mục của phiếu: tiêu đề, "3/4 mục", ba lựa chọn cho mỗi mục và ô mô tả mở ngay dưới (spec resale mục 6.2, 11).
 * Tách từ màn phiếu để phiếu lần một và phiếu kiểm lại dùng chung, giữ nguyên hình thức và hành vi cũ.
 */
import {
  INSPECTION_ANSWERS,
  INSPECTION_NOTE_MAX,
  type InspectionAnswer,
  type InspectionResult,
  type TechnicianInspection,
} from '@homecare/shared';
import type { ReactNode } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { inspectionNoteLabel } from './report-draft';

const answerLabels: Record<InspectionAnswer, string> = {
  OK: 'Đạt',
  DEFECT: 'Có lỗi',
  NOT_TESTED: 'Chưa kiểm được',
};
const answerTones = {
  OK: { button: 'border-emerald-200 bg-emerald-50', text: 'text-emerald-800' },
  DEFECT: { button: 'border-rose-200 bg-rose-50', text: 'text-rose-800' },
  NOT_TESTED: { button: 'border-amber-200 bg-amber-50', text: 'text-amber-800' },
} satisfies Record<InspectionAnswer, { button: string; text: string }>;

type Answer = Pick<InspectionResult, 'answer' | 'note'>;

// Mục 6.5: người mua đọc được mô tả lỗi, nên nhắc trước khi KTV gõ, ở cả phiếu lần một và phiếu kiểm lại.
export function NotePrivacyHint() {
  return (
    <Text className="text-sm text-slate-600">
      Người mua đọc được mô tả lỗi. Đừng ghi địa chỉ, số điện thoại hay tên khách.
    </Text>
  );
}

export function ChecklistGroup({
  title,
  items,
  answers,
  missing,
  disabled,
  onAnswer,
  extra,
}: {
  title: string;
  items: TechnicianInspection['checklist'];
  answers: Partial<Record<string, Answer>>;
  // Câu nhắc của từng mục còn thiếu; mục chưa trả lời có khóa nhưng câu rỗng.
  missing: ReadonlyMap<string, string>;
  disabled: boolean;
  onAnswer: (code: string, answer: Answer) => void;
  // Phần thêm dưới một mục, ví dụ ô serial.
  extra?: (code: string) => ReactNode;
}) {
  return (
    <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-4">
      <View className="flex-row items-center gap-2">
        <Text accessibilityRole="header" className="flex-1 text-lg font-bold text-slate-950">
          {title}
        </Text>
        <Text className="rounded-full bg-sky-50 px-3 py-1 text-xs font-bold text-sky-800">
          {items.filter(({ code }) => !missing.has(code)).length}/{items.length} mục
        </Text>
      </View>
      {items.map(({ code, label }) => {
        const answer = answers[code];
        const noteLabel = answer && inspectionNoteLabel(code, answer.answer);
        const reminder = missing.get(code);
        return (
          <View key={code} className="gap-2">
            <Text className="font-semibold text-slate-900">{label}</Text>
            <View className="flex-row gap-1">
              {INSPECTION_ANSWERS.map((value) => {
                const selected = answer?.answer === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={label + ', ' + answerLabels[value]}
                    accessibilityState={{ checked: selected }}
                    disabled={disabled}
                    onPress={() => {
                      if (!selected) onAnswer(code, { answer: value });
                    }}
                    className={`min-h-11 min-w-0 flex-1 justify-center rounded-xl border px-1 ${selected ? answerTones[value].button : 'border-slate-200 bg-slate-50'}`}
                  >
                    <Text
                      adjustsFontSizeToFit
                      numberOfLines={1}
                      className={`text-center text-xs font-semibold ${selected ? answerTones[value].text : 'text-slate-700'}`}
                    >
                      {answerLabels[value]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {noteLabel && answer ? (
              <TextInput
                accessibilityLabel={noteLabel + ', ' + label}
                editable={!disabled}
                maxLength={INSPECTION_NOTE_MAX}
                multiline
                placeholder={noteLabel}
                value={answer.note ?? ''}
                onChangeText={(note) => onAnswer(code, { answer: answer.answer, note })}
                className="min-h-11 rounded-xl border border-slate-300 px-3 py-2 text-slate-950"
              />
            ) : null}
            {extra?.(code)}
            {/* Mục chưa trả lời đã rõ vì ba nút còn trống; chỉ nhắc phần dễ sót sau khi chọn. */}
            {reminder ? <Text className="text-sm text-amber-800">{reminder}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}
