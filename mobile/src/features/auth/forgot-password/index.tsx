import { forgotPasswordSchema } from '@homecare/shared';
import { router } from 'expo-router';
import { ArrowLeft, Check, Mail, Send, ShieldCheck } from 'lucide-react-native';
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
import { ApiError, requestPasswordReset } from '@/lib/api-client';

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.details?.[0]?.message ?? error.message;
  return error instanceof Error ? error.message : 'Không thể gửi yêu cầu. Vui lòng thử lại.';
}

/** HC-89 · Quên mật khẩu: nhập email, server luôn trả 202 để không dò tài khoản (HC-22). */
export default function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    const parsed = forgotPasswordSchema.safeParse({ email: email.trim() });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Email không hợp lệ');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await requestPasswordReset(parsed.data);
      setSent(true);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const backToLogin = () => (router.canGoBack() ? router.back() : router.replace('/login'));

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
          {/* Giống prototype: panel giới thiệu + tiêu đề "Khôi phục tài khoản của bạn". */}
          <View className="bg-blue-600 px-6 pb-8 pt-6">
            <View className="flex-row items-center gap-3">
              <View className="h-11 w-11 items-center justify-center rounded-2xl bg-white/20">
                <ShieldCheck size={22} color="#ffffff" />
              </View>
              <View>
                <Text className="text-lg font-bold text-white">HomeCare</Text>
                <Text className="text-sm text-white/80">Super App</Text>
              </View>
            </View>
            <Text className="mt-6 text-2xl font-bold leading-8 text-white">
              Khôi phục tài khoản của bạn
            </Text>
            <Text className="mt-2 text-sm leading-6 text-white/85">
              Đừng lo lắng. Chúng tôi sẽ gửi hướng dẫn đặt lại mật khẩu đến email của bạn.
            </Text>
            <View className="mt-4 gap-2">
              {[
                'Bảo mật tài khoản nhiều lớp',
                'Khôi phục mật khẩu nhanh chóng',
                'Đồng bộ trên mọi thiết bị',
              ].map((line) => (
                <View key={line} className="flex-row items-center gap-2.5">
                  <View className="h-3 w-3 rounded-full bg-white" />
                  <Text className="text-sm text-white/90">{line}</Text>
                </View>
              ))}
            </View>
          </View>

          <View className="px-5 pt-6">
            {!sent ? (
              <View className="rounded-3xl border border-slate-200 bg-white p-5">
                <Text className="text-2xl font-bold text-slate-900">Quên mật khẩu</Text>
                <Text className="mt-2 text-sm leading-6 text-slate-500">
                  Nhập email để nhận hướng dẫn đặt lại mật khẩu
                </Text>

                <Text className="mb-2 mt-6 text-sm font-medium text-slate-700">Email</Text>
                <View className="flex-row items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4">
                  <Mail size={18} color="#94a3b8" />
                  <TextInput
                    accessibilityLabel="Email"
                    value={email}
                    onChangeText={setEmail}
                    placeholder="example@gmail.com"
                    placeholderTextColor="#94a3b8"
                    autoCapitalize="none"
                    autoComplete="email"
                    keyboardType="email-address"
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
                  className={`mt-6 h-12 flex-row items-center justify-center gap-2 rounded-2xl ${
                    busy ? 'bg-blue-300' : 'bg-blue-500 active:bg-blue-600'
                  }`}
                >
                  {busy ? (
                    <ActivityIndicator color="#ffffff" />
                  ) : (
                    <Text className="text-sm font-bold text-white">Gửi liên kết</Text>
                  )}
                  {!busy && <Send size={18} color="#ffffff" />}
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={backToLogin}
                  className="mt-6 flex-row items-center gap-2"
                >
                  <ArrowLeft size={18} color="#64748b" />
                  <Text className="text-sm font-bold text-slate-500">Quay lại đăng nhập</Text>
                </Pressable>
              </View>
            ) : (
              <View className="items-center rounded-3xl border border-slate-200 bg-white p-6">
                <View className="h-20 w-20 items-center justify-center rounded-3xl bg-emerald-100">
                  <Send size={34} color="#059669" />
                </View>
                <Text className="mt-5 text-center text-2xl font-bold text-slate-900">
                  Kiểm tra email của bạn
                </Text>
                <Text className="mt-3 text-center text-sm leading-6 text-slate-500">
                  Chúng tôi đã gửi hướng dẫn đặt lại mật khẩu đến:
                </Text>
                <View className="mt-4 w-full items-center rounded-2xl border border-slate-200 bg-slate-50 px-5 py-4">
                  <Text className="font-bold text-blue-600">{email.trim()}</Text>
                </View>
                <Text className="mt-3 text-center text-xs leading-5 text-slate-500">
                  Mở liên kết trong email bằng điện thoại này để đặt mật khẩu mới. Liên kết chỉ dùng
                  một lần và hết hạn sau 30 phút.
                </Text>
                <View className="mt-4 flex-row items-center gap-1.5">
                  <Check size={14} color="#059669" />
                  <Text className="text-xs font-semibold text-emerald-700">
                    Nếu không thấy email, hãy kiểm tra hộp thư rác.
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  onPress={backToLogin}
                  className="mt-6 h-12 w-full items-center justify-center rounded-2xl bg-blue-500 active:bg-blue-600"
                >
                  <Text className="text-sm font-bold text-white">Quay lại đăng nhập</Text>
                </Pressable>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
