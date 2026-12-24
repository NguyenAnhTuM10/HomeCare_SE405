// Bộ giao diện Sương sớm: trạng thái đang tải, trống, lỗi, mất mạng dùng chung cho mọi màn mới.
import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { ApiError } from '@/lib/api-client';
import { Mascot, type Mood } from './fun';
import { Radius, Spacing, useTheme } from './theme';
import { Button, T } from './ui';

/** Khung mờ giữ chỗ trong lúc tải; nhịp sáng tối vài lần rồi nghỉ. */
export function Skeleton({
  height = 96,
  width = '100%',
}: {
  height?: number;
  width?: number | `${number}%`;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (!reduced) opacity.set(withRepeat(withTiming(0.5, { duration: 700 }), 8, true));
  }, [opacity, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View
      style={[
        { height, width, borderRadius: Radius.md, backgroundColor: theme.backgroundElement },
        style,
      ]}
    />
  );
}

export function LoadingState({ label = 'Đang tải', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <View accessible accessibilityLabel={label} style={styles.loading}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} />
      ))}
    </View>
  );
}

/** Trống: Nếp, một câu nói chuyện gì, một câu nói làm gì tiếp, và nút (nếu có việc để làm). */
export function EmptyState({
  title,
  line,
  mood = 'idle',
  children,
}: {
  title: string;
  line?: string;
  mood?: Mood;
  children?: ReactNode;
}) {
  return (
    <View style={styles.empty}>
      <Mascot mood={mood} size={84} />
      <T kind="heading" style={styles.center}>
        {title}
      </T>
      {line ? (
        <T kind="body" color="textSecondary" style={styles.center}>
          {line}
        </T>
      ) : null}
      {children}
    </View>
  );
}

/** Lỗi tải dữ liệu; mất mạng (status 0) nói riêng để người dùng biết phải làm gì. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const offline = error instanceof ApiError && error.status === 0;
  return (
    <EmptyState
      mood="think"
      title={offline ? 'Mất mạng rồi' : 'Mình chưa tải được'}
      line={
        offline
          ? 'Bạn kiểm tra Wi-Fi hoặc dữ liệu di động rồi thử lại nhé.'
          : error instanceof ApiError
            ? error.message
            : 'Bạn thử lại sau ít phút nhé.'
      }
    >
      <Button label="Thử lại" variant="secondary" onPress={onRetry} />
    </EmptyState>
  );
}

const styles = StyleSheet.create({
  loading: { gap: Spacing.three },
  empty: { alignItems: 'center', gap: Spacing.two, padding: Spacing.four },
  center: { textAlign: 'center' },
});
