/**
 * HC-88 · Màn đăng ký tài khoản khách (lớp UI). Cùng phong cách login/index.tsx; câu chữ lấy từ
 * form đăng ký của prototype (legacy/web/src/portal/RootShell.jsx). Logic kiểm form và map lỗi nằm
 * ở register-form.ts. Được Expo Router mở ở /register từ tab "Đăng ký" của màn đăng nhập.
 */
import { router } from 'expo-router';
import { Eye, EyeOff, Lock, Mail, Phone, ShieldCheck, User, UserPlus } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { homeRouteFor, useAuth } from '@/auth/auth-context';
import { ApiError } from '@/lib/api-client';
import {
  mapRegisterError,
  validateRegisterForm,
  type RegisterErrors,
  type RegisterField,
  type RegisterFormValues,
} from './register-form';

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

  // Chờ guard render lại với phiên mới rồi mới chuyển trang, giống màn đăng nhập.
  useEffect(() => {
    if (user) router.replace(homeRouteFor(user.role));
  }, [user]);

  const setField = (field: RegisterField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    // Sửa ô nào thì xóa lỗi của ô đó để khách thấy ngay đã khác.
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };

  const submit = async () => {
    if (submitting.current) return;
    const result = validateRegisterForm(values);
    setErrors(result.errors);
    if (!result.input) return;

    submitting.current = true;
    setBusy(true);
    try {
      await register(result.input, { persist: true });
    } catch (error) {
      setErrors(
        error instanceof ApiError
          ? mapRegisterError(error, values)
          : { form: 'Không thể đăng ký. Vui lòng thử lại.' },
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={['top']}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          className="flex-1"
          contentContainerStyle={{ paddingBottom: 32 }}
          keyboardShouldPersistTaps="handled"
        >
          <View className="bg-slate-950 px-6 pb-12 pt-6">
            <View className="flex-row items-center gap-3">
              <View className="h-12 w-12 items-center justify-center rounded-2xl bg-white">
                <ShieldCheck size={24} color="#020617" />
              </View>
              <View>
                <Text className="text-lg font-bold text-white">HomeCare</Text>
                <Text className="text-sm text-slate-300">Nền tảng chăm sóc nhà ở</Text>
              </View>
            </View>
          </View>

          <View className="-mt-6 px-4">
            <View className="rounded-[28px] border border-white bg-white p-6">
              <View className="mb-6 flex-row rounded-2xl bg-slate-100 p-1">
                <Pressable
                  onPress={() => router.replace('/login')}
                  className="h-10 flex-1 items-center justify-center rounded-xl"
                >
                  <Text className="text-sm font-bold text-slate-500">Đăng nhập</Text>
                </Pressable>
                <View className="h-10 flex-1 items-center justify-center rounded-xl bg-white">
                  <Text className="text-sm font-bold text-slate-950">Đăng ký</Text>
                </View>
              </View>

              <Text className="text-sm font-semibold uppercase tracking-wide text-slate-700">
                Tạo tài khoản khách hàng
              </Text>
              <Text className="mt-2 text-3xl font-bold text-slate-950">Bắt đầu với HomeCare</Text>
              <Text className="mt-2 text-sm leading-6 text-slate-500">
                Tạo tài khoản để đặt lịch, theo dõi thiết bị và quản lý thanh toán cho gia đình bạn.
              </Text>

              <Field
                label="Họ và tên"
                icon={<User size={18} color="#94a3b8" />}
                error={errors.fullName}
                first
              >
                <TextInput
                  value={values.fullName}
                  onChangeText={(text) => setField('fullName', text)}
                  placeholder="Nguyễn Văn A"
                  placeholderTextColor="#94a3b8"
                  autoComplete="name"
                  returnKeyType="next"
                  className={inputClass(errors.fullName, 'pr-4')}
                />
              </Field>

              <Field label="Email" icon={<Mail size={18} color="#94a3b8" />} error={errors.email}>
                <TextInput
                  value={values.email}
                  onChangeText={(text) => setField('email', text)}
                  placeholder="example@gmail.com"
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  autoComplete="email"
                  returnKeyType="next"
                  className={inputClass(errors.email, 'pr-4')}
                />
              </Field>

              <Field
                label="Số điện thoại (không bắt buộc)"
                icon={<Phone size={18} color="#94a3b8" />}
                error={errors.phone}
              >
                <TextInput
                  value={values.phone}
                  onChangeText={(text) => setField('phone', text)}
                  placeholder="0912345678"
                  placeholderTextColor="#94a3b8"
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  returnKeyType="next"
                  className={inputClass(errors.phone, 'pr-4')}
                />
              </Field>

              <Field
                label="Mật khẩu"
                icon={<Lock size={18} color="#94a3b8" />}
                error={errors.password}
                hint="Tối thiểu 8 ký tự, gồm chữ cái và chữ số."
                trailing={
                  <EyeToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                }
              >
                <TextInput
                  value={values.password}
                  onChangeText={(text) => setField('password', text)}
                  placeholder="••••••••"
                  placeholderTextColor="#94a3b8"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoComplete="new-password"
                  returnKeyType="next"
                  className={inputClass(errors.password, 'pr-12')}
                />
              </Field>

              <Field
                label="Xác nhận mật khẩu"
                icon={<Lock size={18} color="#94a3b8" />}
                error={errors.confirmPassword}
              >
                <TextInput
                  value={values.confirmPassword}
                  onChangeText={(text) => setField('confirmPassword', text)}
                  placeholder="••••••••"
                  placeholderTextColor="#94a3b8"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoComplete="new-password"
                  returnKeyType="go"
                  onSubmitEditing={() => void submit()}
                  className={inputClass(errors.confirmPassword, 'pr-4')}
                />
              </Field>

              <Text className="mt-4 text-xs leading-5 text-slate-500">
                Khi tạo tài khoản, bạn đồng ý với điều khoản sử dụng và chính sách bảo mật của
                HomeCare.
              </Text>

              {errors.form ? (
                <View className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
                  <Text className="text-sm font-semibold text-red-700">{errors.form}</Text>
                </View>
              ) : null}

              <Pressable
                disabled={busy}
                onPress={() => void submit()}
                className={`mt-6 h-12 flex-row items-center justify-center gap-2 rounded-2xl ${
                  busy ? 'bg-slate-300' : 'bg-slate-950 active:bg-slate-800'
                }`}
              >
                {busy ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <UserPlus size={18} color="#ffffff" />
                )}
                <Text className="text-sm font-bold text-white">
                  {busy ? 'Đang đăng ký...' : 'Tạo tài khoản'}
                </Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Viền đỏ khi ô đang có lỗi; phần còn lại giống ô của màn đăng nhập. */
function inputClass(error: string | undefined, right: string): string {
  return `h-12 rounded-2xl border ${
    error ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-slate-50'
  } pl-12 ${right} text-sm text-slate-950`;
}

function Field({
  label,
  icon,
  error,
  hint,
  trailing,
  first,
  children,
}: {
  label: string;
  icon: ReactNode;
  error?: string;
  hint?: string;
  trailing?: ReactNode;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <View className={first ? 'mt-8' : 'mt-4'}>
      <Text className="text-sm font-bold text-slate-700">{label}</Text>
      <View className="mt-2">
        <View className="absolute left-4 top-[15px] z-10">{icon}</View>
        {children}
        {trailing}
      </View>
      {error ? (
        <Text className="mt-1 text-xs font-semibold text-red-600">{error}</Text>
      ) : hint ? (
        <Text className="mt-1 text-xs text-slate-500">{hint}</Text>
      ) : null}
    </View>
  );
}

function EyeToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <Pressable onPress={onToggle} hitSlop={8} className="absolute right-4 top-[15px]">
      {shown ? <EyeOff size={18} color="#94a3b8" /> : <Eye size={18} color="#94a3b8" />}
    </Pressable>
  );
}
