/** Video trong trang chi tiết bài: hiện bìa, chạm để phát hoặc dừng ngay tại chỗ. */
import type { CommunityVideo } from '@homecare/shared';
import { useIsFocused } from 'expo-router';
import { Play } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { mediaSource } from '@/features/social/media';
import { Icon, Radius, useTheme } from '@/ui';
import { useVideoMuted } from './mute';
import { VideoPlayer } from './video-player';

export function InlineVideo({ video }: { video: CommunityVideo }) {
  const theme = useTheme();
  const focused = useIsFocused();
  const muted = useVideoMuted();
  // Chưa chạm thì chưa tạo trình phát, đỡ tải video người đọc không xem.
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const source = mediaSource(video.path);
  const on = playing && focused;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={on ? 'Tạm dừng video' : 'Phát video'}
      onPress={() => {
        setStarted(true);
        setPlaying(!on);
      }}
      style={[styles.box, { backgroundColor: theme.backgroundSelected }]}
    >
      {video.posterPath ? (
        <AuthImage source={mediaSource(video.posterPath)} style={StyleSheet.absoluteFill} />
      ) : null}
      {started && source ? (
        <VideoPlayer uri={source.uri} playing={on} muted={muted} onProgress={() => undefined} />
      ) : null}
      {!on ? (
        <View style={[styles.play, { backgroundColor: theme.card }]}>
          <Icon icon={Play} color="primary" />
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: Radius.md,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  play: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
