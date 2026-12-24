/**
 * Ô video của màn đăng bài: quay hoặc chọn (tối đa 60 giây, 30 MB, kiểm trước khi gửi), thanh tiến độ tải lên,
 * rồi hỏi lại server tới khi xử lý xong. Đăng bài được ngay khi đang xử lý (spec market mục 4.4).
 */
import * as ImagePicker from 'expo-image-picker';
import { Film, Video } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, ProgressBar, Spacing, T } from '@/ui';
import { communityError, getCommunityVideo, uploadCommunityVideo } from './community-api';
import { videoProblem } from './video-logic';

export type VideoDraft = { videoId: string };

export function VideoUpload({
  onChange,
  onBusy,
  disabled,
}: {
  onChange: (video: VideoDraft | undefined) => void;
  onBusy: (busy: boolean) => void;
  disabled: boolean;
}) {
  const [progress, setProgress] = useState<number>();
  const [status, setStatus] = useState<'PROCESSING' | 'READY' | 'FAILED'>();
  const [videoId, setVideoId] = useState<string>();
  const [seconds, setSeconds] = useState<number | null>(null);
  const [error, setError] = useState('');
  const task = useRef<AbortController>(null);

  useEffect(() => () => task.current?.abort(), []);

  useEffect(() => {
    if (!videoId || status !== 'PROCESSING') return;
    const timer = setInterval(() => {
      void getCommunityVideo(videoId)
        .then((video) => {
          setStatus(video.status);
          if (video.status === 'FAILED') {
            setError('Video này xử lý không được. Hãy chọn video khác.');
            onChange(undefined);
          }
        })
        // Mất mạng tạm thời: lần hỏi sau thử lại.
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [videoId, status, onChange]);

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
      if (problem) {
        setError(problem);
        return;
      }
      await upload(asset.uri, length);
    } catch {
      setError('Không mở được video này. Hãy chọn video khác.');
    }
  }

  async function upload(uri: string, length: number | null) {
    task.current?.abort();
    task.current = new AbortController();
    setSeconds(length);
    setVideoId(undefined);
    setStatus(undefined);
    onChange(undefined);
    onBusy(true);
    setProgress(0);
    try {
      const uploaded = await uploadCommunityVideo(uri, setProgress, task.current.signal);
      setVideoId(uploaded.videoId);
      setStatus(uploaded.status);
      if (uploaded.status !== 'FAILED') onChange({ videoId: uploaded.videoId });
    } catch (cause) {
      setError(communityError(cause));
    } finally {
      setProgress(undefined);
      onBusy(false);
    }
  }

  const busy = progress !== undefined;
  return (
    <View style={styles.box}>
      {busy && (
        <>
          <ProgressBar value={progress} />
          <T kind="small" color="textSecondary">
            Đang tải lên {Math.round(progress * 100)}%
          </T>
        </>
      )}
      {!busy && status === 'PROCESSING' && (
        <T color="textSecondary">Video đang được xử lý. Bạn đăng luôn cũng được.</T>
      )}
      {!busy && status === 'READY' && (
        <T color="success">Video đã sẵn sàng{seconds ? ` (${Math.round(seconds)} giây)` : ''}.</T>
      )}
      <Button
        variant="secondary"
        icon={Video}
        label="Quay video"
        disabled={disabled || busy}
        onPress={() => void pick(true)}
      />
      <Button
        variant="secondary"
        icon={Film}
        label="Chọn video có sẵn"
        disabled={disabled || busy}
        onPress={() => void pick(false)}
      />
      <T kind="small" color="textSecondary">
        Tối đa 60 giây, 30 MB.
      </T>
      {!!error && <T color="warning">{error}</T>}
    </View>
  );
}

const styles = StyleSheet.create({ box: { gap: Spacing.two } });
