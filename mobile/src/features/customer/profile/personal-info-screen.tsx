/**
 * Màn sửa họ tên và số điện thoại của khách (HC-32).
 * Tab Hồ sơ mở màn này để đọc và lưu thông tin qua API profile.
 */
import { profileUpdateSchema, type ProfileView } from '@homecare/shared';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/auth/auth-context';
import {
  BookingButton,
  BookingField,
  BookingLoading,
  BookingNotice,
} from '@/features/customer/booking/booking-controls';
import { api, ApiError } from '@/lib/api-client';
import {
  profileChanges,
  profileFieldErrors,
  profileSaveError,
  type ProfileFields,
} from './profile-form';
import { ProfileScreen } from './profile-screen';
import { useProfile } from './use-profile';

export default function PersonalInfoScreen() {
  const { user } = useAuth();
  const { profile, error, loading, reload } = useProfile(user?.id);

  return (
    <ProfileScreen title="Thông tin cá nhân">
      {loading ? (
        <BookingLoading label="Đang tải thông tin cá nhân..." />
      ) : error ? (
        <>
          <BookingNotice message={error} error />
          <BookingButton label="Thử lại" onPress={reload} />
        </>
      ) : profile ? (
        <PersonalInfoForm initial={profile} />
      ) : null}
    </ProfileScreen>
  );
}

function PersonalInfoForm({ initial }: { initial: ProfileView }) {
  const { updateName } = useAuth();
  const [profile, setProfile] = useState(initial);
  const [fields, setFields] = useState({ name: initial.name, phone: initial.phone ?? '' });
  const [errors, setErrors] = useState<Partial<ProfileFields>>({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const active = useRef(false);
  const changes = profileChanges(profile, fields);

  function edit(field: keyof ProfileFields, value: string) {
    setFields((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setError('');
    setSaved(false);
  }

  async function save() {
    if (!changes || active.current) return;
    setError('');
    const result = profileUpdateSchema.safeParse(changes);
    if (!result.success) {
      setErrors(profileFieldErrors(result.error.issues));
      return;
    }
    // Khóa trước khi đợi mạng để lần chạm thứ hai không gửi thêm yêu cầu.
    active.current = true;
    setSaving(true);
    setErrors({});
    try {
      const updated = await api<ProfileView>('/profile', {
        method: 'PUT',
        body: result.data,
        ownerId: initial.id,
      });
      setProfile(updated);
      updateName(updated.name);
      setFields({ name: updated.name, phone: updated.phone ?? '' });
      setSaved(true);
    } catch (cause) {
      // Giữ bản đang nhập khi lưu thất bại để khách sửa hoặc thử lại.
      const failure = profileSaveError(
        cause instanceof ApiError ? cause : { code: '', message: 'Không thể lưu thông tin.' },
      );
      setErrors(failure.fields ?? {});
      setError(failure.message ?? '');
    } finally {
      active.current = false;
      setSaving(false);
    }
  }

  return (
    <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-4">
      <View className="gap-1">
        <BookingField
          label="Họ tên"
          autoCapitalize="words"
          value={fields.name}
          editable={!saving}
          onChangeText={(value) => edit('name', value)}
        />
        {!!errors.name && (
          <Text accessibilityLiveRegion="polite" className="text-sm text-rose-700">
            {errors.name}
          </Text>
        )}
      </View>
      <View className="gap-1">
        <BookingField
          label="Số điện thoại"
          keyboardType="phone-pad"
          value={fields.phone}
          editable={!saving}
          onChangeText={(value) => edit('phone', value)}
        />
        {!!errors.phone && (
          <Text accessibilityLiveRegion="polite" className="text-sm text-rose-700">
            {errors.phone}
          </Text>
        )}
      </View>
      <View className="gap-1">
        <Text className="text-sm font-semibold text-slate-700">Email</Text>
        <Text className="rounded-2xl bg-slate-100 px-3 py-3 text-slate-900">
          {profile.email ?? 'Chưa cập nhật'}
        </Text>
        <Text className="text-sm text-slate-600">Email dùng để đăng nhập nên không đổi được</Text>
      </View>
      {!!error && <BookingNotice message={error} error />}
      {saved && <BookingNotice message="Đã lưu thay đổi" />}
      <BookingButton
        label={saving ? 'Đang lưu thay đổi...' : 'Lưu thay đổi'}
        busy={saving}
        disabled={!changes || saving}
        onPress={() => void save()}
      />
      {!changes && !saved && (
        <Text className="text-sm text-slate-600">Thay đổi họ tên hoặc số điện thoại để lưu.</Text>
      )}
    </View>
  );
}
