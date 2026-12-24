/**
 * Ô thêm ảnh dùng chung: chụp mới hoặc chọn nhiều ảnh có sẵn, xóa, và đặt ảnh bìa khi cần.
 * Chỉ giữ danh sách ảnh trên máy; màn hình gọi nó tự tải ảnh lên. Dùng ở đăng đồ cũ và cộng đồng.
 */
import * as ImagePicker from 'expo-image-picker';
import { Camera, ImagePlus, Star, X } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { Capture } from '@/features/technician/reports/capture';
import { shrinkPhoto } from '@/lib/photo-file';

/** `key` là khóa ảnh đã có trên server; ảnh mới chỉ có `uri`. */
export type LocalPhoto = { uri: string; headers?: Record<string, string>; key?: string };

export function PhotoInput({
  photos,
  onChange,
  onBusy,
  max,
  disabled = false,
  cover = false,
  captureTitle = 'Chụp ảnh',
}: {
  photos: LocalPhoto[];
  onChange: (photos: LocalPhoto[]) => void;
  /** Báo cho màn cha đang xử lý ảnh vừa chọn, để khóa nút gửi và không gửi thiếu ảnh. */
  onBusy?: (busy: boolean) => void;
  max: number;
  disabled?: boolean;
  /** Bật khi ảnh đầu tiên là ảnh bìa và người dùng được đổi bìa. */
  cover?: boolean;
  captureTitle?: string;
}) {
  const [camera, setCamera] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const locked = disabled || picking;
  const full = photos.length >= max;

  function add(uris: string[]) {
    const fresh = uris.filter((uri) => !photos.some((photo) => photo.uri === uri));
    onChange([...photos, ...fresh.map((uri) => ({ uri }))].slice(0, max));
  }

  async function pick() {
    setPicking(true);
    onBusy?.(true);
    setError('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: max - photos.length,
        quality: 1,
      });
      if (result.canceled) return;
      const uris: string[] = [];
      // Thu nhỏ lần lượt để máy yếu không phải giữ nhiều ảnh gốc trong bộ nhớ cùng lúc.
      for (const asset of result.assets.slice(0, max - photos.length))
        uris.push(await shrinkPhoto(asset.uri, asset.width, asset.height));
      add(uris);
    } catch {
      setError('Không mở được ảnh này. Hãy chọn ảnh khác hoặc chụp mới.');
    } finally {
      setPicking(false);
      onBusy?.(false);
    }
  }

  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap gap-3">
        {photos.map((photo, index) => (
          <View key={photo.uri} className="w-24 gap-1">
            <View>
              <AuthImage className="h-24 w-24 rounded-xl bg-slate-200" source={photo} />
              {!locked && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Xóa ảnh ${index + 1}`}
                  hitSlop={10}
                  onPress={() => onChange(photos.filter((_, i) => i !== index))}
                  className="absolute right-1 top-1 h-7 w-7 items-center justify-center rounded-full bg-slate-950/70"
                >
                  <X size={16} color="#ffffff" />
                </Pressable>
              )}
            </View>
            {cover && index === 0 && (
              <View className="min-h-8 flex-row items-center justify-center gap-1">
                <Star size={12} color="#4338ca" fill="#4338ca" />
                <Text className="text-xs font-bold text-indigo-700">Ảnh bìa</Text>
              </View>
            )}
            {cover && index > 0 && !locked && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Đặt ảnh ${index + 1} làm bìa`}
                hitSlop={8}
                onPress={() => onChange([photo, ...photos.filter((_, i) => i !== index)])}
                className="min-h-8 items-center justify-center"
              >
                <Text className="text-xs font-semibold text-slate-600">Đặt làm bìa</Text>
              </Pressable>
            )}
          </View>
        ))}
      </View>
      {full ? (
        <Text className="text-sm text-slate-600">Đã đủ {max} ảnh.</Text>
      ) : (
        <View className="flex-row gap-3">
          <SourceButton
            label="Chụp ảnh"
            disabled={locked}
            onPress={() => setCamera(true)}
            icon={<Camera size={20} color="#4338ca" />}
          />
          <SourceButton
            label="Chọn từ máy"
            disabled={locked}
            onPress={() => void pick()}
            icon={
              picking ? (
                <ActivityIndicator color="#4338ca" accessibilityLabel="Đang xử lý ảnh" />
              ) : (
                <ImagePlus size={20} color="#4338ca" />
              )
            }
          />
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-rose-700">
          {error}
        </Text>
      )}
      {camera && (
        <Capture
          title={captureTitle}
          close={(uri) => {
            setCamera(false);
            if (uri) add([uri]);
          }}
        />
      )}
    </View>
  );
}

function SourceButton({
  label,
  icon,
  disabled,
  onPress,
}: {
  label: string;
  icon: React.ReactNode;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className="min-h-12 flex-1 flex-row items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 active:bg-indigo-100 disabled:opacity-50"
    >
      {icon}
      <Text className="font-semibold text-indigo-700">{label}</Text>
    </Pressable>
  );
}
