/**
 * Thành phần ảnh HC-99 cho bản nháp POST /disputes và GET /disputes/:id.
 * Dùng chung trình xem cho ảnh trên máy và URL đọc tạm thời.
 */
import { useState } from 'react';
import { Image, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Trash2 } from 'lucide-react-native';

export function Photos({ uris, remove }: { uris: string[]; remove?: (index: number) => void }) {
  const [preview, setPreview] = useState('');
  return (
    <View className="flex-row flex-wrap gap-3">
      {uris.map((uri, index) => (
        <View key={uri}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={'Xem ảnh ' + (index + 1)}
            onPress={() => setPreview(uri)}
          >
            <Image className="h-24 w-24 rounded-xl bg-slate-200" source={{ uri }} />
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
      {!!preview && (
        <Modal onRequestClose={() => setPreview('')}>
          <SafeAreaView className="flex-1 bg-black">
            <Pressable
              accessibilityRole="button"
              className="self-end p-4"
              onPress={() => setPreview('')}
            >
              <Text className="font-semibold text-white">Đóng</Text>
            </Pressable>
            <Image className="flex-1" resizeMode="contain" source={{ uri: preview }} />
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
}
