import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Linking, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export function Capture({ title, close }: { title: string; close: (uri?: string) => void }) {
  const [permission, request] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  async function shoot() {
    setReady(false);
    try {
      const photo = await camera.current?.takePictureAsync({ quality: 0.65 });
      if (!photo) throw new Error();
      const context = ImageManipulator.manipulate(photo.uri);
      if (Math.max(photo.width, photo.height) > 1600)
        context.resize(photo.width > photo.height ? { width: 1600 } : { height: 1600 });
      const image = await context.renderAsync();
      const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
      close(result.uri);
    } catch {
      setError('Không chụp được ảnh. Vui lòng thử lại.');
      setReady(true);
    }
  }
  return (
    <Modal onRequestClose={() => close()}>
      <SafeAreaView className="flex-1 bg-black">
        <View className="flex-row justify-between p-5">
          <Text className="font-bold text-white">{title}</Text>
          <Pressable onPress={() => close()}>
            <Text className="text-white">Đóng</Text>
          </Pressable>
        </View>
        {permission?.granted ? (
          <>
            <CameraView
              ref={camera}
              style={{ flex: 1 }}
              facing="back"
              onCameraReady={() => setReady(true)}
              onMountError={() => setError('Không mở được camera. Hãy đóng và thử lại.')}
            />
            <Pressable
              disabled={!ready}
              accessibilityLabel="Chụp ảnh"
              onPress={shoot}
              className="my-6 h-16 w-16 self-center rounded-full border-4 border-sky-500 bg-white disabled:opacity-40"
            />
          </>
        ) : (
          permission && (
            <View className="m-auto items-center gap-4">
              <Text className="text-white">Cần quyền camera để chụp ảnh báo cáo.</Text>
              <Pressable
                onPress={() =>
                  void (permission.canAskAgain ? request() : Linking.openSettings()).catch(() =>
                    setError('Không thể yêu cầu quyền camera.'),
                  )
                }
              >
                <Text className="text-sky-300">
                  {permission.canAskAgain ? 'Cho phép camera' : 'Mở cài đặt'}
                </Text>
              </Pressable>
            </View>
          )
        )}
        {!!error && <Text className="p-4 text-white">{error}</Text>}
      </SafeAreaView>
    </Modal>
  );
}
