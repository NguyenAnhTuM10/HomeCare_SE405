import { resetPasswordSchema } from '@homecare/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, Check, Eye, EyeOff, KeyRound, Lock } from 'lucide-react-native';
import { useState } from 'react';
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
import { ApiError, resetPasswordWithToken } from '@/lib/api-client';

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.details?.[0]?.message ?? error.message;
  return error instanceof Error ? error.message : 'Không thể đặt lại mật khẩu. Vui lòng thử lại.';
}

/**
 * HC-89 · Đặt lại mật khẩu, mở từ deep link trong email: `homecare://reset-password?token=...`.
 * Token một lần; thành công thì mọi phiên cũ bị đăng xuất (HC-22).
 */
export default function ResetPasswordScreen() {
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = Array.isArray(params.token) ? params.token[0] : params.token;
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (!token) {
      setError('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.');
      return;
    }
    if (password !== confirm) {
      setError('Mật khẩu nhập lại không khớp.');
      return;
    }
    const parsed = resetPasswordSchema.safeParse({ token, newPassword: password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Mật khẩu không hợp lệ');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await resetPasswordWithToken(parsed.data);
      setDone(true);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const goLogin = () => router.replace('/login');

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
          <View className="bg-blue-600 px-6 pb-8 pt-6">
            <View className="h-11 w-11 items-center justify-center rounded-2xl bg-white/20">
              <KeyRound size={22} color="#ffffff" />
            </View>
            <Text className="mt-5 text-2xl font-bold leading-8 text-white">Đặt lại mật khẩu</Text>
            <Text className="mt-2 text-sm leading-6 text-white/85">
              Tạo mật khẩu mới cho tài khoản HomeCare của bạn.
            </Text>
          </View>

          <View className="px-5 pt-6">
            {!token ? (
              <View className="rounded-3xl border border-slate-200 bg-white p-5">
                <Text className="text-lg font-bold text-slate-900">
                  Liên kết không hợp lệ hoặc đã hết hạn
                </Text>
                <Text className="mt-2 text-sm leading-6 text-slate-500">
                  Hãy quay lại màn Quên mật khẩu và yêu cầu một liên kết mới. Liên kết chỉ dùng một
                  lần và hết hạn sau 30 phút.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={goLogin}
                  className="mt-5 h-12 flex-row items-center justify-center gap-2 rounded-2xl bg-blue-500 active:bg-blue-600"
                >
                  <ArrowLeft size={18} color="#ffffff" />
                  <Text className="text-sm font-bold text-white">Quay lại đăng nhập</Text>
                </Pressable>
              </View>
            ) : done ? (
              <View className="items-center rounded-3xl border border-slate-200 bg-white p-6">
                <View className="h-20 w-20 items-center justify-center rounded-3xl bg-emerald-100">
                  <Check size={36} color="#059669" />
                </View>
                <Text className="mt-5 text-center text-2xl font-bold text-slate-900">
                  Đã đặt lại mật khẩu
                </Text>
                <Text className="mt-3 text-center text-sm leading-6 text-slate-500">
                  Các phiên đăng nhập cũ đã bị đăng xuất trên mọi thiết bị. Hãy đăng nhập lại bằng
                  mật khẩu mới.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={goLogin}
                  className="mt-6 h-12 w-full items-center justify-center rounded-2xl bg-blue-500 active:bg-blue-600"
                >
                  <Text className="text-sm font-bold text-white">Quay lại đăng nhập</Text>
                </Pressable>
              </View>
            ) : (
              <View className="rounded-3xl border border-slate-200 bg-white p-5">
                <Text className="mb-2 text-sm font-medium text-slate-700">Mật khẩu mới</Text>
                <View className="flex-row items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4">
                  <Lock size={18} color="#94a3b8" />
                  <TextInput
                    accessibilityLabel="Mật khẩu mới"
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Tối thiểu 8 ký tự, có chữ và số"
                    placeholderTextColor="#94a3b8"
                    secureTextEntry={!show}
                    autoCapitalize="none"
                    className="h-12 flex-1 text-slate-950"
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    onPress={() => setShow((value) => !value)}
                    hitSlop={8}
                  >
                    {show ? (
                      <EyeOff size={18} color="#94a3b8" />
                    ) : (
                      <Eye size={18} color="#94a3b8" />
                    )}
                  </Pressable>
                </View>

                <Text className="mb-2 mt-4 text-sm font-medium text-slate-700">
                  Nhập lại mật khẩu mới
                </Text>
                <View className="flex-row items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4">
                  <Lock size={18} color="#94a3b8" />
                  <TextInput
                    accessibilityLabel="Nhập lại mật khẩu mới"
                    value={confirm}
                    onChangeText={setConfirm}
                    placeholder="Nhập lại mật khẩu"
                    placeholderTextColor="#94a3b8"
                    secureTextEntry={!show}
                    autoCapitalize="none"
                    className="h-12 flex-1 text-slate-950"
                  />
                </View>

                {!!error && (
                  <Text
                    accessibilityRole="alert"
                    className="mt-3 text-sm font-semibold text-rose-600"
                  >
                    {error}
                  </Text>
                )}

                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={() => void submit()}
                  className={`mt-6 h-12 items-center justify-center rounded-2xl ${
                    busy ? 'bg-blue-300' : 'bg-blue-500 active:bg-blue-600'
                  }`}
                >
                  {busy ? (
                    <ActivityIndicator color="#ffffff" />
                  ) : (
                    <Text className="text-sm font-bold text-white">Đặt lại mật khẩu</Text>
                  )}
                </Pressable>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
