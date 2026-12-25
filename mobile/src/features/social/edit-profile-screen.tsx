/** Sửa trang cá nhân: tên hiển thị, giới thiệu, ảnh đại diện và ảnh bìa. Chỉ gửi trường đã đổi. */
import { updateSocialProfileSchema, type SocialProfile } from '@homecare/shared';
import * as ImagePicker from 'expo-image-picker';
import { ImagePlus, Volume2, VolumeX } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import {
  Button,
  ErrorState,
  Field,
  LoadingState,
  Radius,
  Screen,
  ScreenHeader,
  setSoundEnabled,
  SettingRow,
  Spacing,
  T,
  useGoBack,
  useSoundEnabled,
  useTheme,
} from '@/ui';
import { useCommunityBase } from '@/features/community/base';
import { shrinkPhoto } from '@/lib/photo-file';
import { Avatar } from './avatar';
import { mediaSource } from '@/lib/media';
import { getMe, socialError, updateMe, uploadSocialPhoto } from './social-api';
import { useLoad } from '@/lib/query';

export function EditProfileScreen() {
  const me = useLoad('me', getMe);
  const back = useGoBack(useCommunityBase());
  if (!me.data) {
    return (
      <Screen header={<ScreenHeader title="Sửa trang" onBack={back} />}>
        {me.error ? <ErrorState error={me.error} onRetry={me.reload} /> : <LoadingState />}
      </Screen>
    );
  }
  return <Form profile={me.data} back={back} />;
}

type Picked = { uri: string; key?: string };

function Form({ profile, back }: { profile: SocialProfile; back: () => void }) {
  const theme = useTheme();
  const soundOn = useSoundEnabled();
  const [name, setName] = useState(profile.name);
  const [bio, setBio] = useState(profile.bio);
  const [avatar, setAvatar] = useState<Picked>();
  const [cover, setCover] = useState<Picked>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  async function pick(set: (photo: Picked) => void) {
    setError('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
      });
      const asset = result.assets?.[0];
      if (result.canceled || !asset) return;
      set({ uri: await shrinkPhoto(asset.uri, asset.width, asset.height) });
    } catch {
      setError('Không mở được ảnh này. Hãy chọn ảnh khác.');
    }
  }

  async function save() {
    if (saving.current) return;
    setError('');
    saving.current = true;
    setBusy(true);
    try {
      const upload = async (photo: Picked | undefined, set: (next: Picked) => void) => {
        if (!photo) return undefined;
        if (photo.key) return photo.key;
        const { photoKey } = await uploadSocialPhoto(photo.uri);
        set({ ...photo, key: photoKey });
        return photoKey;
      };
      const input = updateSocialProfileSchema.safeParse({
        displayName: name.trim() === profile.name ? undefined : name,
        bio,
        avatarKey: await upload(avatar, setAvatar),
        coverKey: await upload(cover, setCover),
      });
      if (!input.success) {
        setError(input.error.issues[0]?.message ?? 'Thông tin chưa hợp lệ.');
        return;
      }
      await updateMe(input.data);
      back();
    } catch (cause) {
      setError(socialError(cause));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <Screen
      header={<ScreenHeader title="Sửa trang" onBack={back} />}
      footer={
        <>
          {!!error && <T color="warning">{error}</T>}
          <Button label="Lưu thay đổi" loading={busy} onPress={() => void save()} />
        </>
      }
    >
      <View style={[styles.cover, { backgroundColor: theme.marker }]}>
        {(cover || profile.coverPath) && (
          <AuthImage
            source={cover ? { uri: cover.uri } : mediaSource(profile.coverPath)}
            style={StyleSheet.absoluteFill}
          />
        )}
      </View>
      <Button
        variant="secondary"
        icon={ImagePlus}
        label="Đổi ảnh bìa"
        onPress={() => void pick(setCover)}
      />
      <View style={styles.avatar}>
        {avatar ? (
          <AuthImage source={{ uri: avatar.uri }} style={styles.picked} />
        ) : (
          <Avatar name={profile.name} path={profile.avatarPath} size={88} />
        )}
        <Button variant="ghost" label="Đổi ảnh đại diện" onPress={() => void pick(setAvatar)} />
      </View>
      <Field label="Tên hiển thị" value={name} onChangeText={setName} maxLength={40} />
      <Field label="Giới thiệu" value={bio} onChangeText={setBio} maxLength={200} multiline />
      <SettingRow
        icon={soundOn ? Volume2 : VolumeX}
        label="Âm thanh trong app"
        value={soundOn ? 'Đang bật' : 'Đang tắt'}
        last
        onPress={() => setSoundEnabled(!soundOn)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  cover: { height: 120, borderRadius: Radius.lg, overflow: 'hidden' },
  avatar: { alignItems: 'center', gap: Spacing.two },
  picked: { width: 88, height: 88, borderRadius: 44 },
});
