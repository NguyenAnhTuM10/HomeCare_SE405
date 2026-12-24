/**
 * Một trình phát cho một video trong danh sách dọc. Danh sách chỉ gắn thành phần này cho video đang xem
 * và hai video kề, nên tối đa 3 trình phát; video kề dùng để tải trước.
 */
import { useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect } from 'react';
import { Platform, StyleSheet } from 'react-native';

export function VideoPlayer({
  uri,
  playing,
  muted,
  onProgress,
}: {
  uri: string;
  playing: boolean;
  muted: boolean;
  onProgress: (seconds: number, duration: number) => void;
}) {
  // Điện thoại nhớ video đã tải: lướt ngược lại hay mở lại bảng tin là phát ngay.
  const player = useVideoPlayer({ uri, useCaching: Platform.OS !== 'web' }, (instance) => {
    instance.loop = true;
    instance.muted = muted;
    instance.timeUpdateEventInterval = 0.25;
    // Có 1 giây dữ liệu là phát, tải trước tối đa 12 giây để không giành mạng của video đang xem.
    instance.bufferOptions = { minBufferForPlayback: 1, preferredForwardBufferDuration: 12 };
  });

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);
  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [player, playing]);
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    if (playing) onProgress(currentTime, player.duration);
  });

  return (
    <VideoView
      player={player}
      style={styles.video}
      contentFit="cover"
      // Android: lớp vẽ này cuộn theo danh sách và không che đen ảnh bìa lúc chưa có khung hình đầu.
      surfaceType="textureView"
      nativeControls={false}
    />
  );
}

// Thẻ <video> ở bản web giữ cỡ 300x150 nếu chỉ neo bốn cạnh, nên phải đặt cả rộng và cao.
const styles = StyleSheet.create({
  video: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
});
