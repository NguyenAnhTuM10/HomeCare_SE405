import { router } from 'expo-router';
import {
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Fingerprint,
  Home,
  Lock,
  Mail,
  ShieldCheck,
  Wrench,
} from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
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
import { ApiError, hasStoredRefreshToken } from '@/lib/api-client';
import { biometricAvailable, isBiometricEnabled } from '@/lib/biometric';

/**
 * Login for both roles, copied from the prototype (legacy/web/src/portal/RootShell.jsx) and
 * re-laid out for a phone: the dark welcome panel becomes the header, everything else keeps the
 * prototype's colours, wording and icons. Register and password reset are separate tickets.
 */
export default function LoginScreen() {
  const { user, signIn, unlockWithBiometric } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [canBiometric, setCanBiometric] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(''), 4200);
    return () => clearTimeout(timer);
  }, [message]);

  // Navigate only after the guards have re-rendered with the new session (the target tabs exist).
  useEffect(() => {
    if (user) router.replace(homeRouteFor(user.role));
  }, [user]);

  // HC-46: còn phiên đã lưu + đã bật vân tay/Face ID thì hiện nút mở khóa nhanh.
  useEffect(() => {
    let active = true;
    void (async () => {
      const ok =
        (await isBiometricEnabled()) &&
        (await biometricAvailable()) &&
        (await hasStoredRefreshToken());
      if (active) setCanBiometric(ok);
    })();
    return () => {
      active = false;
    };
  }, []);

  const biometricUnlock = async () => {
    setUnlockBusy(true);
    setMessage('');
    try {
      const next = await unlockWithBiometric();
      if (!next) setMessage('Chưa mở khóa được. Vui lòng thử lại hoặc đăng nhập bằng mật khẩu.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const submit = async () => {
    const cleanIdentifier = identifier.trim();
    if (cleanIdentifier.length < 3) {
      setMessage('Vui lòng nhập email hoặc mã kỹ thuật viên.');
      return;
    }
    if (!password) {
      setMessage('Vui lòng nhập mật khẩu.');
      return;
    }

    setBusy(true);
    setMessage('');
    try {
      await signIn({ identifier: cleanIdentifier, password }, { persist: remember });
    } catch (error) {
      setMessage(errorText(error));
    } finally {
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

            <Text className="mt-8 text-xs font-semibold uppercase tracking-wide text-slate-300">
              Quản lý dịch vụ tại nhà
            </Text>
            <Text className="mt-3 text-2xl font-bold leading-8 text-white">
              Theo dõi lịch hẹn, thiết bị và thanh toán trong một tài khoản.
            </Text>
            <Text className="mt-3 text-sm leading-6 text-slate-300">
              HomeCare giúp khách hàng đặt lịch nhanh hơn, đồng thời hỗ trợ đội kỹ thuật tiếp nhận
              và cập nhật công việc theo đúng lịch trình.
            </Text>

            <View className="mt-5 flex-row gap-3">
              <RoleCard
                icon={<Home size={20} color="#e2e8f0" />}
                title="Khách hàng"
                detail="Quản lý nhà, thiết bị, lịch hẹn, hóa đơn và thông báo dịch vụ."
              />
              <RoleCard
                icon={<Wrench size={20} color="#e2e8f0" />}
                title="Kỹ thuật viên"
                detail="Xem lịch làm việc, nhận yêu cầu và cập nhật tiến độ phục vụ."
              />
            </View>
          </View>

          <View className="-mt-6 px-4">
            <View className="rounded-[28px] border border-white bg-white p-6">
              <View className="mb-6 flex-row rounded-2xl bg-slate-100 p-1">
                <View className="h-10 flex-1 items-center justify-center rounded-xl bg-white">
                  <Text className="text-sm font-bold text-slate-950">Đăng nhập</Text>
                </View>
                <Pressable
                  onPress={() => router.push('/register')}
                  className="h-10 flex-1 items-center justify-center rounded-xl"
                >
                  <Text className="text-sm font-bold text-slate-500">Đăng ký</Text>
                </Pressable>
              </View>

              <Text className="text-sm font-semibold uppercase tracking-wide text-slate-700">
                Chào mừng trở lại
              </Text>
              <Text className="mt-2 text-3xl font-bold text-slate-950">Đăng nhập HomeCare</Text>
              <Text className="mt-2 text-sm leading-6 text-slate-500">
                Sử dụng email khách hàng hoặc mã nhân sự để vào đúng không gian làm việc của bạn.
              </Text>

              <Text className="mt-8 text-sm font-bold text-slate-700">Email hoặc mã nhân sự</Text>
              <View className="mt-2">
                <View className="absolute left-4 top-[15px] z-10">
                  <Mail size={18} color="#94a3b8" />
                </View>
                <TextInput
                  value={identifier}
                  onChangeText={setIdentifier}
                  placeholder="name@example.com hoặc TECH-088"
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  returnKeyType="next"
                  className="h-12 rounded-2xl border border-slate-200 bg-slate-50 pl-12 pr-4 text-sm text-slate-950"
                />
              </View>

              <Text className="mt-4 text-sm font-bold text-slate-700">Mật khẩu</Text>
              <View className="mt-2">
                <View className="absolute left-4 top-[15px] z-10">
                  <Lock size={18} color="#94a3b8" />
                </View>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="••••••••"
                  placeholderTextColor="#94a3b8"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoComplete="current-password"
                  returnKeyType="go"
                  onSubmitEditing={() => void submit()}
                  className="h-12 rounded-2xl border border-slate-200 bg-slate-50 pl-12 pr-12 text-sm text-slate-950"
                />
                <Pressable
                  onPress={() => setShowPassword((visible) => !visible)}
                  hitSlop={8}
                  className="absolute right-4 top-[15px]"
                >
                  {showPassword ? (
                    <EyeOff size={18} color="#94a3b8" />
                  ) : (
                    <Eye size={18} color="#94a3b8" />
                  )}
                </Pressable>
              </View>

              <View className="mt-4 flex-row items-center justify-between">
                <Pressable
                  onPress={() => setRemember((value) => !value)}
                  className="flex-row items-center gap-2"
                >
                  <View
                    className={`h-5 w-5 items-center justify-center rounded border ${
                      remember ? 'border-slate-950 bg-slate-950' : 'border-slate-300 bg-white'
                    }`}
                  >
                    {remember ? <Check size={12} color="#ffffff" /> : null}
                  </View>
                  <Text className="text-sm text-slate-600">Ghi nhớ đăng nhập</Text>
                </Pressable>
                <Pressable onPress={() => router.push('/forgot-password')} hitSlop={8}>
                  <Text className="text-sm font-bold text-slate-800">Quên mật khẩu?</Text>
                </Pressable>
              </View>

              {message ? (
                <View className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <Text className="text-sm font-semibold text-slate-700">{message}</Text>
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
                  <ArrowRight size={18} color="#ffffff" />
                )}
                <Text className="text-sm font-bold text-white">
                  {busy ? 'Đang xác thực...' : 'Đăng nhập'}
                </Text>
              </Pressable>

              {canBiometric ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={unlockBusy}
                  onPress={() => void biometricUnlock()}
                  className="mt-3 h-12 flex-row items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white active:bg-slate-50"
                >
                  {unlockBusy ? (
                    <ActivityIndicator color="#020617" />
                  ) : (
                    <Fingerprint size={18} color="#020617" />
                  )}
                  <Text className="text-sm font-bold text-slate-950">
                    Mở khóa bằng vân tay / Face ID
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="link"
                onPress={() => router.push('/technician-apply')}
                className="mt-3 min-h-12 items-center justify-center"
              >
                <Text className="text-center text-sm text-slate-700">
                  Muốn làm kỹ thuật viên?{' '}
                  <Text className="font-bold text-slate-950">Đăng ký tại đây</Text>
                </Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function RoleCard({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return (
    <View className="flex-1 rounded-2xl border border-white/10 bg-white/10 p-3">
      <View className="h-9 w-9 items-center justify-center rounded-xl bg-white/15">{icon}</View>
      <Text className="mt-3 text-sm font-bold text-white">{title}</Text>
      <Text className="mt-1 text-xs leading-5 text-slate-300">{detail}</Text>
    </View>
  );
}

/** Field-level validation messages from the API beat the generic summary. */
function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    return error.details?.[0]?.message ?? error.message;
  }
  return error instanceof Error ? error.message : 'Không thể đăng nhập.';
}
