// Bộ giao diện Sương sớm: linh vật Nếp, pháo giấy, banner đúng/sai, số chạy, gợn sóng.
// Mọi thứ đứng yên khi máy bật Giảm chuyển động.

import { useEffect, useState, type ReactNode } from 'react';
import { CircleCheck, Lightbulb } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  SlideInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';

import { MASCOT } from './brand';
import { Radius, Spacing, useTheme } from './theme';
import { Durations, feel, Springs } from './motion';

import { Icon, Row, T } from './ui';

export type Mood = 'idle' | 'happy' | 'cheer' | 'think';

/** Linh vật Nếp: ngôi nhà nhỏ biết cười, vẽ bằng SVG theo hàm `pal` của bản mẫu đã chốt. */
export function Mascot({ mood = 'idle', size = 72 }: { mood?: Mood; size?: number }) {
  const { name } = MASCOT;
  const reduced = useReducedMotion();
  const y = useSharedValue(0);
  const tilt = useSharedValue(0);
  const scale = useSharedValue(1);

  useEffect(() => {
    if (reduced) return;
    if (mood === 'cheer') {
      y.value = withSequence(
        withSpring(-size * 0.28, Springs.pop),
        withSpring(0, Springs.pop),
        withSpring(-size * 0.18, Springs.pop),
        withSpring(0, Springs.gentle),
      );
      scale.value = withSequence(withTiming(0.9, { duration: 90 }), withSpring(1, Springs.pop));
    } else if (mood === 'happy') {
      y.value = withSequence(withSpring(-size * 0.16, Springs.pop), withSpring(0, Springs.gentle));
    } else if (mood === 'think') {
      tilt.value = withSequence(
        withTiming(-10, { duration: 160 }),
        withTiming(8, { duration: 220 }),
        withSpring(0, Springs.gentle),
      );
    } else {
      // Gentle breathing, a few times only: idle motion should not loop forever.
      scale.value = withRepeat(
        withSequence(withTiming(1.04, { duration: 900 }), withTiming(1, { duration: 900 })),
        4,
        false,
      );
    }
  }, [mood, reduced, scale, size, tilt, y]);

  const motion = useAnimatedStyle(() => ({
    transform: [{ translateY: y.value }, { rotate: `${tilt.value}deg` }, { scale: scale.value }],
  }));

  return (
    <Animated.View
      style={[{ width: size, height: size }, motion]}
      accessible
      accessibilityLabel={
        mood === 'think' ? `${name} đang suy nghĩ` : mood === 'idle' ? name : `${name} đang vui`
      }
    >
      <Svg width={size} height={size} viewBox="0 0 64 64">
        <Rect x={44} y={9} width={8} height={15} rx={3} fill="#3E95D6" />
        <Rect x={10} y={24} width={44} height={36} rx={13} fill="#BFE3FB" />
        <Path
          d="M8.5 31.5a4.5 4.5 0 0 1-2.5-8L27.5 6.5a7 7 0 0 1 9 0L58 23.5a4.5 4.5 0 0 1-2.5 8z"
          fill="#3E95D6"
        />
        <Ellipse cx={24} cy={41} rx={3.5} ry={4.5} fill="#0B2540" />
        <Ellipse cx={40} cy={41} rx={3.5} ry={4.5} fill="#0B2540" />
        <Circle cx={25.3} cy={39.3} r={1.3} fill="#FFFFFF" />
        <Circle cx={41.3} cy={39.3} r={1.3} fill="#FFFFFF" />
        {mood === 'think' ? (
          <Circle cx={32} cy={50} r={2.5} fill="#0B2540" />
        ) : (
          <Path d="M27 48h10a5 5 0 0 1-10 0z" fill="#0B2540" />
        )}
        <Ellipse cx={17.5} cy={48} rx={3.5} ry={2} fill="#F7B6C1" />
        <Ellipse cx={46.5} cy={48} rx={3.5} ry={2} fill="#F7B6C1" />
      </Svg>
    </Animated.View>
  );
}

const CONFETTI_COLORS = ['#7CC4F5', '#8EDDC4', '#B9C2F2', '#CDE7FB', '#F7B6C1', '#3E95D6'];

function ConfettiPiece({ index, width }: { index: number; width: number }) {
  // Deterministic spread so the burst looks the same every time and never needs Math.random in render.
  const angle = (index / 26) * Math.PI * 2;
  const dx = Math.cos(angle) * (width * 0.25 + (index % 5) * 14);
  const rise = 90 + (index % 4) * 30;
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(
      (index % 6) * 40,
      withTiming(1, { duration: Durations.celebrate, easing: Easing.out(Easing.quad) }),
    );
  }, [index, t]);
  const style = useAnimatedStyle(() => {
    const p = t.value;
    return {
      opacity: p < 0.8 ? 1 : (1 - p) * 5,
      transform: [
        { translateX: dx * p },
        { translateY: -rise * Math.sin(Math.PI * p) + 260 * p * p },
        { rotate: `${(index % 2 ? 1 : -1) * 540 * p}deg` },
      ],
    };
  });
  return (
    <Animated.View
      style={[
        styles.piece,
        style,
        {
          backgroundColor: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
          borderRadius: index % 3 === 0 ? 6 : 2,
        },
      ]}
    />
  );
}

/** One burst of soft-coloured confetti from the top centre. Skipped entirely with reduced motion. */
export function Confetti({ width = 360 }: { width?: number }) {
  const reduced = useReducedMotion();
  if (reduced) return null;
  return (
    <View pointerEvents="none" style={styles.confetti} aria-hidden>
      {Array.from({ length: 26 }, (_, i) => (
        <ConfettiPiece key={i} index={i} width={width} />
      ))}
    </View>
  );
}

/**
 * Slide-up result banner: mint and cheering when right, soft coral and thinking when not yet.
 * `compact` is for the bottom bar of an exercise, where it must not push the exercise off screen.
 */
export function FeedbackBanner({
  good,
  title,
  compact = false,
  children,
}: {
  good: boolean;
  title: string;
  compact?: boolean;
  children?: ReactNode;
}) {
  const theme = useTheme();
  useEffect(() => {
    feel(good ? 'success' : 'warning');
  }, [good]);
  return (
    <Animated.View
      // Timed, not a spring: a spring overshoots on iPhone and the banner bobs (same fix as Sheet).
      entering={SlideInDown.duration(260).easing(Easing.out(Easing.cubic))}
      accessibilityLiveRegion="polite"
      style={[
        styles.banner,
        compact && styles.bannerCompact,
        { backgroundColor: good ? theme.successSoft : theme.warningSoft },
      ]}
    >
      <Mascot mood={good ? 'cheer' : 'think'} size={compact ? 40 : 52} />
      <View style={styles.bannerText}>
        <Row style={{ gap: Spacing.one }}>
          <Icon
            icon={good ? CircleCheck : Lightbulb}
            size="sm"
            color={good ? 'success' : 'warning'}
          />
          <T kind="heading" color={good ? 'success' : 'warning'}>
            {title}
          </T>
        </Row>
        {children}
      </View>
    </Animated.View>
  );
}

/** "+10 XP" (or any small gain) that pops and floats away. Give it a new `id` each time. */
export function XpBurst({
  id,
  amount,
  unit = 'XP',
}: {
  id: number;
  amount: number;
  unit?: string;
}) {
  const reduced = useReducedMotion();
  const y = useSharedValue(0);
  const opacity = useSharedValue(0);
  useEffect(() => {
    if (id === 0) return;
    opacity.value = withSequence(
      withTiming(1, { duration: 120 }),
      withDelay(reduced ? 600 : 500, withTiming(0, { duration: 300 })),
    );
    y.value = reduced
      ? 0
      : withSequence(
          withTiming(0, { duration: 0 }),
          withTiming(-26, { duration: 900, easing: Easing.out(Easing.quad) }),
        );
  }, [id, opacity, reduced, y]);
  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: y.value }],
  }));
  if (id === 0) return null;
  return (
    <Animated.View pointerEvents="none" style={[styles.xp, style]} aria-hidden>
      <T kind="bodyBold" color="success">
        +{amount} {unit}
      </T>
    </Animated.View>
  );
}

/** Counts up to `value` once (for a completion screen). */
export function CountUp({ value, kind = 'title' }: { value: number; kind?: 'title' | 'heading' }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) return;
    const start = Date.now();
    const timer = setInterval(() => {
      const p = Math.min(1, (Date.now() - start) / 800);
      setShown(Math.round(value * p));
      if (p === 1) clearInterval(timer);
    }, 30);
    return () => clearInterval(timer);
  }, [reduced, value]);
  return (
    <T kind={kind} color="primary">
      {reduced ? value : shown}
    </T>
  );
}

/** Small bob for the "start here" bubble on the path: a few times, then it rests. */
export function Bob({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const y = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    y.value = withRepeat(
      withSequence(withTiming(-5, { duration: 500 }), withTiming(0, { duration: 500 })),
      6,
      false,
    );
  }, [reduced, y]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** Soft ring that ripples out from the current path node, like a drop landing on water. */
export function Ripple({ size, color }: { size: number; color: string }) {
  const reduced = useReducedMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    p.value = withRepeat(
      withTiming(1, { duration: 1600, easing: Easing.out(Easing.quad) }),
      5,
      false,
    );
  }, [p, reduced]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.45 * (1 - p.value),
    transform: [{ scale: 1 + p.value * 0.45 }],
  }));
  if (reduced) return null;
  return (
    <Animated.View
      pointerEvents="none"
      aria-hidden
      style={[
        {
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: 3,
          borderColor: color,
        },
        style,
      ]}
    />
  );
}

export const FadeInSoft = FadeIn.duration(Durations.base);

const styles = StyleSheet.create({
  confetti: {
    position: 'absolute',
    top: 40,
    left: 0,
    right: 0,
    alignItems: 'center',
    height: 1,
    zIndex: 10,
  },
  piece: { position: 'absolute', width: 9, height: 13 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: Radius.lg,
    padding: Spacing.three,
  },
  bannerCompact: { paddingVertical: Spacing.two, gap: Spacing.two },
  bannerText: { flex: 1, gap: Spacing.half },
  xp: { position: 'absolute', right: 0, top: -4 },
});
