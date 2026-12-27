/**
 * Ô video của màn đăng bài: quay hoặc chọn (tối đa 60 giây, 30 MB, kiểm trước khi gửi). Chỉ chọn tệp; việc tải lên
 * do hàng đợi làm ở nền sau khi bấm Đăng (`post-queue.ts`), để người dùng không phải đứng chờ ở màn này.
 */
import * as ImagePicker from 'expo-image-picker';
import { CircleCheck, Film, Video } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Icon, Row, Spacing, T } from '@/ui';
import { videoProblem } from './video-logic';

export type VideoDraft = { uri: string; seconds: number | null };

export function VideoUpload({
  video,
  onChange,
  disabled,
}: {
  video: VideoDraft | undefined;
  onChange: (video: VideoDraft | undefined) => void;
  disabled: boolean;
}) {
  const [error, setError] = useState('');
  const seconds = Math.round(video?.seconds ?? 0);

  async function pick(camera: boolean) {
    setError('');
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        setError('Bạn cho HomeCare dùng máy ảnh để quay, hoặc chọn video có sẵn.');
        return;
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ['videos'],
        videoMaxDuration: 60,
      };
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      const asset = result.assets?.[0];
      if (result.canceled || !asset) return;
      const length = asset.duration ? asset.duration / 1000 : null;
      const problem = videoProblem(length, asset.fileSize ?? null);
      if (problem) setError(problem);
      else onChange({ uri: asset.uri, seconds: length });
    } catch {
      setError('Không mở được video này. Hãy chọn video khác.');
    }
  }

  return (
    <View style={styles.box}>
      {video && (
        <Row>
          <Icon icon={CircleCheck} color="success" />
          <T color="success" style={styles.flex}>
            Đã chọn video{seconds ? ` ${seconds} giây` : ''}. Bấm Đăng là bạn dùng app tiếp được,
            video tự tải lên.
          </T>
        </Row>
      )}
      <Button
        variant="secondary"
        icon={Video}
        label={video ? 'Quay video khác' : 'Quay video'}
        disabled={disabled}
        onPress={() => void pick(true)}
      />
      <Button
        variant="secondary"
        icon={Film}
        label={video ? 'Chọn video khác' : 'Chọn video có sẵn'}
        disabled={disabled}
        onPress={() => void pick(false)}
      />
      <T kind="small" color="textSecondary">
        Tối đa 60 giây, 30 MB.
      </T>
      {!!error && <T color="warning">{error}</T>}
    </View>
  );
}

const styles = StyleSheet.create({ box: { gap: Spacing.two }, flex: { flex: 1 } });
