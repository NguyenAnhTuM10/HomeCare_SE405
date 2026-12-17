import { changePasswordSchema } from '@homecare/shared';
import { Eye, EyeOff, KeyRound, Lock } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { ApiError, changePassword } from '@/lib/api-client';

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.details?.[0]?.message ?? error.message;
  return error instanceof Error ? error.message : 'Không thể đổi mật khẩu. Vui lòng thử lại.';
}

/**
 * HC-89 · Mục "Đổi mật khẩu" trong Hồ sơ (dùng cho cả khách và thợ).
 * Phải nhập mật khẩu hiện tại; đổi xong thiết bị này vẫn đăng nhập, thiết bị khác bị đăng xuất.
 */
export function ChangePasswordCard() {
  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const close = () => {
    if (busy) return;
    setOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirm('');
    setError('');
  };

  const submit = async () => {
    if (newPassword !== confirm) {
      setError('Mật khẩu nhập lại không khớp.');
      return;
    }
    const parsed = changePasswordSchema.safeParse({ currentPassword, newPassword });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Mật khẩu không hợp lệ');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await changePassword(parsed.data);
      setCurrentPassword('');
      setNewPassword('');
      setConfirm('');
      setOpen(false);
      setNotice('Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="mt-6 rounded-3xl border border-slate-200 bg-white p-5">
      <View className="flex-row items-center gap-3">
        <View className="h-11 w-11 items-center justify-center rounded-2xl bg-sky-100">
          <KeyRound size={20} color="#0369a1" />
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-lg font-bold text-slate-950">Đổi mật khẩu</Text>
          <Text className="text-sm text-slate-500">
            Bảo vệ tài khoản bằng mật khẩu mới khi thấy cần thiết.
          </Text>
        </View>
      </View>

      {!!notice && (
        <Text
          accessibilityLiveRegion="polite"
          className="mt-4 rounded-2xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-800"
        >
          {notice}
        </Text>
      )}

      {!open ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setNotice('');
            setError('');
            setOpen(true);
          }}
          className="mt-4 h-11 flex-row items-center justify-center gap-2 rounded-2xl bg-slate-950 active:bg-slate-800"
        >
          <Lock size={16} color="#ffffff" />
          <Text className="text-sm font-bold text-white">Đổi mật khẩu</Text>
        </Pressable>
      ) : (
        <View className="mt-4 gap-3">
          <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
            Mật khẩu hiện tại
          </Text>
          <TextInput
            accessibilityLabel="Mật khẩu hiện tại"
            value={currentPassword}
            onChangeText={setCurrentPassword}
            placeholder="Nhập mật khẩu hiện tại"
            placeholderTextColor="#94a3b8"
            secureTextEntry={!show}
            autoCapitalize="none"
            className="h-12 rounded-2xl border border-slate-200 bg-slate-50 px-4 text-slate-950"
          />

          <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
            Mật khẩu mới
          </Text>
          <View className="flex-row items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4">
            <TextInput
              accessibilityLabel="Mật khẩu mới"
              value={newPassword}
              onChangeText={setNewPassword}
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
              {show ? <EyeOff size={18} color="#94a3b8" /> : <Eye size={18} color="#94a3b8" />}
            </Pressable>
          </View>

          <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
            Nhập lại mật khẩu mới
          </Text>
          <TextInput
            accessibilityLabel="Nhập lại mật khẩu mới"
            value={confirm}
            onChangeText={setConfirm}
            placeholder="Nhập lại mật khẩu mới"
            placeholderTextColor="#94a3b8"
            secureTextEntry={!show}
            autoCapitalize="none"
            className="h-12 rounded-2xl border border-slate-200 bg-slate-50 px-4 text-slate-950"
          />

          {!!error && (
            <Text accessibilityRole="alert" className="text-sm font-semibold text-rose-600">
              {error}
            </Text>
          )}

          <View className="mt-1 flex-row justify-end gap-3">
            <Pressable
              accessibilityRole="button"
              onPress={close}
              className="h-11 justify-center rounded-xl border border-slate-200 px-4"
            >
              <Text className="text-sm font-semibold text-slate-700">Hủy</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => void submit()}
              className={`h-11 justify-center rounded-xl px-4 ${
                busy ? 'bg-slate-400' : 'bg-slate-950'
              }`}
            >
              {busy ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text className="text-sm font-bold text-white">Lưu mật khẩu mới</Text>
              )}
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}
