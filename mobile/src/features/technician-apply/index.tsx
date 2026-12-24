/** Màn nộp đơn và xác nhận theo spec đơn KTV §1, mở từ đăng nhập. */
import { APPLICATION_SKILLS, type TechnicianApplicationReceived } from '@homecare/shared';
import { router } from 'expo-router';
import { CircleCheck, Contact, Wrench } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  BookingButton,
  BookingField,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import { ApiError, api } from '@/lib/api-client';
import { useHardwareBack } from '@/lib/use-hardware-back';
import { ApplicationChoices, TEXT_FIELDS } from './fields';
import {
  CONTACT_FIELDS,
  TRADE_FIELDS,
  fieldErrors,
  toggleSelection,
  validateApplication,
  validateContact,
  type ApplicationField,
  type ApplicationForm,
  type FieldErrors,
} from './form';
import { AREA_SUGGESTIONS, SKILL_LABELS } from './options';

const EMPTY: ApplicationForm = {
  fullName: '',
  phone: '',
  email: '',
  skills: [],
  serviceAreas: [],
  experienceYears: '',
  certificates: '',
  introduction: '',
};
const skills = APPLICATION_SKILLS.map((value) => ({ value, label: SKILL_LABELS[value] }));
const areas = AREA_SUGGESTIONS.map((value) => ({ value, label: value }));
const goLogin = () => router.dismissTo('/login');

export default function TechnicianApplyScreen() {
  const [step, setStep] = useState<1 | 2>(1);
  const [values, setValues] = useState<ApplicationForm>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const positions = useRef<Partial<Record<ApplicationField, number>>>({});
  const pendingScroll = useRef<ApplicationField | undefined>(undefined);
  const submitting = useRef(false);

  useEffect(() => {
    if (!pendingScroll.current) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [step]);

  // Phím quay lại của Android ở bước 2 chỉ lùi một bước, không làm mất đơn đang điền.
  const back = useCallback(() => {
    if (submitting.current) return;
    if (step === 2 && !done) setStep(1);
    else goLogin();
  }, [step, done]);
  useHardwareBack(back);

  function setField<K extends ApplicationField>(key: K, value: ApplicationForm[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function showErrors(next: FieldErrors) {
    setErrors(next);
    const first = [...CONTACT_FIELDS, ...TRADE_FIELDS].find((key) => next[key]);
    if (!first) return;
    const targetStep = CONTACT_FIELDS.some((key) => key === first) ? 1 : 2;
    if (targetStep !== step) {
      pendingScroll.current = first;
      setStep(targetStep);
    } else {
      scroll.current?.scrollTo({ y: positions.current[first] ?? 0, animated: true });
    }
  }

  async function advance() {
    if (submitting.current) return;
    if (step === 1) {
      const next = validateContact(values);
      if (Object.keys(next).length) showErrors(next);
      else setStep(2);
      return;
    }

    setMessage('');
    const result = validateApplication(values);
    if (!result.success) {
      showErrors(fieldErrors(result.error.issues));
      return;
    }

    // Khóa ngay khi bấm để hai lần chạm trước khi render chỉ gửi một yêu cầu.
    submitting.current = true;
    setBusy(true);
    try {
      await api<TechnicianApplicationReceived>('/technician-applications', {
        auth: false,
        method: 'POST',
        body: result.data,
      });
      setDone(true);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VALIDATION_FAILED') {
        const next = fieldErrors(
          (error.details ?? []).map(({ path }) => ({ path: path.split('.') })),
        );
        if (Object.keys(next).length) {
          showErrors(next);
          return;
        }
      }
      setMessage(
        error instanceof ApiError && error.status === 429
          ? 'Bạn đã gửi quá nhiều yêu cầu. Hãy thử lại sau.'
          : 'Chưa gửi được đơn. Kiểm tra kết nối rồi chọn Thử lại.',
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function field(key: ApplicationField, control: ReactNode) {
    return (
      <View
        key={key}
        className="gap-1"
        onLayout={({ nativeEvent }) => {
          const y = nativeEvent.layout.y;
          positions.current[key] = y;
          if (pendingScroll.current === key) {
            pendingScroll.current = undefined;
            scroll.current?.scrollTo({ y, animated: true });
          }
        }}
      >
        {control}
        {errors[key] && (
          <Text accessibilityRole="alert" className="text-sm text-rose-700">
            {errors[key]}
          </Text>
        )}
      </View>
    );
  }

  function textField(key: keyof typeof TEXT_FIELDS) {
    return field(
      key,
      <BookingField
        {...TEXT_FIELDS[key]}
        value={values[key]}
        onChangeText={(text) => setField(key, text)}
        editable={!busy}
      />,
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View className="gap-1 px-4 pb-3 pt-4">
          <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
            {done ? 'Đã nhận đơn' : 'Đăng ký làm kỹ thuật viên'}
          </Text>
          {!done && <Text className="text-sm font-semibold text-slate-600">Bước {step}/2</Text>}
        </View>
        <ScrollView
          ref={scroll}
          key={done ? 'done' : step}
          className="flex-1"
          contentContainerClassName="p-4"
          keyboardShouldPersistTaps="handled"
        >
          {done ? (
            <BookingPanel title="Theo dõi kết quả qua email" icon={CircleCheck}>
              <Text className="text-base leading-6 text-slate-700">
                HomeCare sẽ xem xét hồ sơ và gửi kết quả qua email. Nếu được duyệt, email sẽ có mã
                kỹ thuật viên và hướng dẫn đặt mật khẩu.
              </Text>
            </BookingPanel>
          ) : step === 1 ? (
            <BookingPanel title="Liên hệ" icon={Contact}>
              {CONTACT_FIELDS.map(textField)}
            </BookingPanel>
          ) : (
            <BookingPanel title="Tay nghề" icon={Wrench}>
              {field(
                'skills',
                <ApplicationChoices
                  label="Kỹ năng"
                  options={skills}
                  selected={values.skills}
                  onToggle={(value) => setField('skills', toggleSelection(values.skills, value))}
                  disabled={busy}
                />,
              )}
              {field(
                'serviceAreas',
                <ApplicationChoices
                  label="Khu vực phục vụ"
                  options={areas}
                  selected={values.serviceAreas}
                  onToggle={(value) =>
                    setField('serviceAreas', toggleSelection(values.serviceAreas, value))
                  }
                  disabled={busy}
                />,
              )}
              {textField('experienceYears')}
              {textField('certificates')}
              {textField('introduction')}
            </BookingPanel>
          )}
        </ScrollView>
        <View className="gap-2 border-t border-slate-200 bg-white px-4 py-3">
          {!done && message !== '' && step === 2 && <BookingNotice error message={message} />}
          {done ? (
            <BookingButton label="Về Đăng nhập" onPress={goLogin} />
          ) : (
            <>
              <BookingButton
                label={
                  busy ? 'Đang gửi đơn…' : step === 1 ? 'Tiếp tục' : message ? 'Thử lại' : 'Gửi đơn'
                }
                onPress={() => void advance()}
                busy={busy}
              />
              <BookingButton label="Quay lại" variant="secondary" disabled={busy} onPress={back} />
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
