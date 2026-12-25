// Bộ giao diện Sương sớm: mặt nút chính (gradient nhạt, một tia sáng chạy quanh viền).
import { useIsFocused } from 'expo-router';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { useTheme } from './theme';
import {
  cssGradientLine,
  pillPerimeter,
  SWEEP_LAP_MS,
  SWEEP_REST_MS,
  sweepOffset,
  sweepOpacity,
} from './gradient';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

/**
 * Only one main button per screen runs the light sweep. Every enabled, focused main button registers;
 * the one that mounted last (a sheet opened over a screen) is the one that animates.
 */
const registered: string[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const owner = () => registered[registered.length - 1] ?? '';

function useSweepOwner(wants: boolean) {
  const id = useId();
  useEffect(() => {
    if (!wants) return;
    registered.push(id);
    emit();
    return () => {
      const i = registered.indexOf(id);
      if (i >= 0) registered.splice(i, 1);
      emit();
    };
  }, [id, wants]);
  return useSyncExternalStore(subscribe, owner, owner) === id;
}

/** Streak layers, long and faint to short and bright: [share of the outline, peak opacity, stroke width]. */
const STREAKS = [
  [0.4, 0.28, 3],
  [0.24, 0.5, 3],
  [0.12, 0.85, 3.2],
  [0.02, 1, 4.5],
] as const;

const INSET = 2.25;

/**
 * Face of the main button: the theme's soft 135° gradient, a thin white rim, and (when `sweep` and not reduced
 * motion) one white light sweep around the rim: a lap of ~0.9 s, then a rest of 2.5 s. It fills its parent
 * and never takes touches.
 */
export function PrimarySurface({ sweep }: { sweep: boolean }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const runs = useSweepOwner(sweep && focused && !reduced);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((s) => (s.w === width && s.h === height ? s : { w: width, h: height }));
  };
  const { w, h } = size;
  const line = cssGradientLine(135, w, h);
  const rimW = w - 2 * INSET;
  const rimH = h - 2 * INSET;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={onLayout}>
      {w > 0 ? (
        <Svg width={w} height={h}>
          <Defs>
            <LinearGradient
              id="face"
              gradientUnits="userSpaceOnUse"
              x1={line.x1}
              y1={line.y1}
              x2={line.x2}
              y2={line.y2}
            >
              <Stop offset="0" stopColor={theme.gradientFrom} />
              <Stop offset="0.5" stopColor={theme.gradientMid} />
              <Stop offset="1" stopColor={theme.gradientTo} />
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={w} height={h} rx={h / 2} fill="url(#face)" />
          <Rect
            x={1.2}
            y={1.2}
            width={w - 2.4}
            height={h - 2.4}
            rx={(h - 2.4) / 2}
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity={0.55}
            strokeWidth={1.2}
          />
          {runs ? <Sweep w={rimW} h={rimH} /> : null}
        </Svg>
      ) : null}
    </View>
  );
}

function Sweep({ w, h }: { w: number; h: number }) {
  const lap = useSharedValue(0);
  useEffect(() => {
    // lap 0 → 1, rest at 1 (everything hidden), snap back to 0, repeat.
    lap.set(
      withRepeat(
        withSequence(
          withTiming(1, { duration: SWEEP_LAP_MS, easing: Easing.linear }),
          withTiming(1, { duration: SWEEP_REST_MS }),
          withTiming(0, { duration: 0 }),
        ),
        -1,
      ),
    );
  }, [lap]);
  const perimeter = pillPerimeter(w, h);
  return (
    <>
      {STREAKS.map(([share, peak, width]) => (
        <Streak
          key={share}
          lap={lap}
          w={w}
          h={h}
          perimeter={perimeter}
          dash={share * perimeter}
          peak={peak}
          width={width}
        />
      ))}
    </>
  );
}

function Streak({
  lap,
  w,
  h,
  perimeter,
  dash,
  peak,
  width,
}: {
  lap: { get: () => number };
  w: number;
  h: number;
  perimeter: number;
  dash: number;
  peak: number;
  width: number;
}) {
  const animatedProps = useAnimatedProps(() => {
    const p = lap.get();
    return {
      strokeDashoffset: sweepOffset(p, dash, perimeter),
      strokeOpacity: sweepOpacity(p, peak),
    };
  });
  return (
    <AnimatedRect
      x={INSET}
      y={INSET}
      width={w}
      height={h}
      rx={h / 2}
      fill="none"
      stroke="#FFFFFF"
      strokeWidth={width}
      strokeLinecap="round"
      strokeDasharray={[dash, perimeter - dash]}
      animatedProps={animatedProps}
    />
  );
}
