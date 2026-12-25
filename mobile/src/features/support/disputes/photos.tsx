/**
 * Thành phần ảnh HC-99 cho bản nháp POST /disputes và GET /disputes/:id.
 * Dùng chung trình xem cho ảnh trên máy và ảnh đọc qua API (có header Authorization).
 */
import { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Trash2 } from 'lucide-react-native';
import { AuthImage } from '@/components/AuthImage';

type Source = { uri: string; headers?: Record<string, string> };

export function Photos({
  sources,
  remove,
}: {
  sources: Source[];
  remove?: (index: number) => void;
}) {
  const [preview, setPreview] = useState<Source | null>(null);
  return (
    <View className="flex-row flex-wrap gap-3">
      {sources.map((source, index) => (
        <View key={source.uri}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={'Xem ảnh ' + (index + 1)}
            onPress={() => setPreview(source)}
          >
            <AuthImage className="h-24 w-24 rounded-xl bg-slate-200" source={source} />
          </Pressable>
          {remove && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'Xóa ảnh ' + (index + 1)}
              onPress={() => remove(index)}
              className="min-h-11 flex-row items-center justify-center gap-1"
            >
              <Trash2 size={16} color="#be123c" />
              <Text className="text-rose-700">Xóa</Text>
            </Pressable>
          )}
        </View>
      ))}
      {preview && (
        <Modal onRequestClose={() => setPreview(null)}>
          <SafeAreaView className="flex-1 bg-black">
            <Pressable
              accessibilityRole="button"
              className="self-end p-4"
              onPress={() => setPreview(null)}
            >
              <Text className="font-semibold text-white">Đóng</Text>
            </Pressable>
            <AuthImage className="flex-1" resizeMode="contain" source={preview} />
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
}
