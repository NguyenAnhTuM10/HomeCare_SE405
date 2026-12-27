/**
 * HC-88 · Màn đăng ký tài khoản khách (lớp UI), chung khung Sương sớm với màn đăng nhập (../auth-frame.tsx).
 * Logic kiểm form và map lỗi nằm ở register-form.ts. Được Expo Router mở ở /register từ tab "Đăng ký" của màn
 * đăng nhập.
 */
import { router } from 'expo-router';
import { Lock, Mail, Phone, User } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';

import { homeRouteFor, useAuth } from '@/auth/auth-context';
import { ApiError } from '@/lib/api-client';
import { Button, Field, T } from '@/ui';
import { AuthFrame, useAuthFrame } from '../auth-frame';
import { PasswordEye } from '../password-eye';
import {
  mapRegisterError,
  validateRegisterForm,
  type RegisterErrors,
  type RegisterField,
  type RegisterFormValues,
} from './register-form';

/** Thứ tự các ô trên màn: phím Tiếp trên bàn phím và việc tìm ô lỗi đầu tiên đều theo thứ tự này. */
const ORDER: RegisterField[] = ['fullName', 'email', 'phone', 'password', 'confirmPassword'];

const EMPTY: RegisterFormValues = {
  fullName: '',
  email: '',
  phone: '',
  password: '',
  confirmPassword: '',
};

export default function RegisterScreen() {
  const { user, register } = useAuth();
  const [values, setValues] = useState<RegisterFormValues>(EMPTY);
  const [errors, setErrors] = useState<RegisterErrors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  // Khóa đồng bộ: setBusy chưa kịp render khi bấm hai lần liên tiếp, ref thì chặn ngay (AC1e).
  const submitting = useRef(false);
  const frame = useAuthFrame();
  const inputs = useRef<Partial<Record<RegisterField, TextInputInstance | null>>>({});

  // Chờ guard render lại với phiên mới rồi mới chuyển trang, giống màn đăng nhập.
  useEffect(() => {
    if (user) router.replace(homeRouteFor(user.role));
  }, [user]);

  const setField = (field: RegisterField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    // Sửa ô nào thì xóa lỗi của ô đó để khách thấy ngay đã khác.
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };

  // Nút ở chân nên ô sai có thể đang bị cuộn khuất: đưa ô sai đầu tiên vào màn, không thì bấm như không có gì.
  const showErrors = (next: RegisterErrors) => {
    setErrors(next);
    const first = ORDER.find((field) => next[field]);
    if (first) frame.reveal(inputs.current[first] ?? null);
  };

  const submit = async () => {
    if (submitting.current) return;
    const result = validateRegisterForm(values);
    showErrors(result.errors);
    if (!result.input) return;

    submitting.current = true;
    setBusy(true);
    try {
      await register(result.input, { persist: true });
    } catch (error) {
      showErrors(
        error instanceof ApiError
          ? mapRegisterError(error, values)
          : { form: 'Không thể đăng ký. Vui lòng thử lại.' },
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  // Phần giống nhau của năm ô: giá trị, lỗi, phím Tiếp sang ô kế; ô cuối thì gửi luôn.
  const bind = (field: RegisterField) => {
    const next = ORDER[ORDER.indexOf(field) + 1];
    return {
      ref: (input: TextInputInstance | null) => {
        inputs.current[field] = input;
      },
      value: values[field],
      error: errors[field],
      onChangeText: (text: string) => setField(field, text),
      onFocus: () => frame.onFieldFocus(inputs.current[field] ?? null),
      returnKeyType: next ? ('next' as const) : ('go' as const),
      submitBehavior: next ? ('submit' as const) : ('blurAndSubmit' as const),
      onSubmitEditing: () => (next ? inputs.current[next]?.focus() : void submit()),
    };
  };

  return (
    <AuthFrame
      frame={frame}
      tab="register"
      title="Tạo tài khoản mới"
      line="Để đặt lịch, theo dõi thiết bị và thanh toán cho gia đình bạn."
      error={errors.form}
      action={<Button label="Tạo tài khoản" loading={busy} onPress={() => void submit()} />}
    >
      <Field
        {...bind('fullName')}
        label="Họ và tên"
        icon={User}
        placeholder="Nguyễn Văn A"
        autoComplete="name"
      />
      <Field
        {...bind('email')}
        label="Email"
        icon={Mail}
        placeholder="example@gmail.com"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        autoComplete="email"
      />
      <Field
        {...bind('phone')}
        label="Số điện thoại (không bắt buộc)"
        icon={Phone}
        placeholder="0912345678"
        keyboardType="phone-pad"
        autoComplete="tel"
      />
      <Field
        {...bind('password')}
        label="Mật khẩu"
        icon={Lock}
        hint="Tối thiểu 8 ký tự, gồm chữ cái và chữ số."
        trailing={
          <PasswordEye shown={showPassword} onToggle={() => setShowPassword((on) => !on)} />
        }
        placeholder="••••••••"
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoComplete="new-password"
      />
      <Field
        {...bind('confirmPassword')}
        label="Xác nhận mật khẩu"
        icon={Lock}
        placeholder="••••••••"
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoComplete="new-password"
      />
      <T kind="small" color="textSecondary">
        Khi tạo tài khoản, bạn đồng ý với điều khoản sử dụng và chính sách bảo mật của HomeCare.
      </T>
    </AuthFrame>
  );
}
