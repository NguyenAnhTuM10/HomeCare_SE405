// Bộ giao diện Sương sớm: bản đồ đường giao hàng tự vẽ (đường đi từ dưới lên, cuối đường là nhà),
// vẽ lại theo `scene` của bản mẫu đã chốt. Trang trí bằng tông lạnh; chữ luôn nằm trên nhãn trắng.
import { Check, type LucideIcon } from 'lucide-react-native';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { Nature, Radius, softShadow, useTheme } from './theme';
import { Icon, T } from './ui';

export interface MapStop {
  label: string;
  icon: LucideIcon;
  /** done: đã qua (bạc hà, dấu tích); now: đang ở đây (xanh, gợn sóng); todo: chưa tới. */
  state: 'done' | 'now' | 'todo';
}

// Vị trí 4 chặng theo % khung, từ dưới lên; `flip` là nhãn nằm bên trái nút.
const SPOTS = [
  { x: 24, y: 88, flip: false },
  { x: 74, y: 69, flip: true },
  { x: 28, y: 49, flip: false },
  { x: 70, y: 31, flip: true },
] as const;

const ROAD =
  'M85 575C85 500 90 480 170 440S265 400 263 380 180 320 130 300 95 285 100 270 170 215 249 172';

const HILLS = [
  [20, 250, 92, 64, '#BFE3D6'],
  [350, 330, 96, 76, '#B3DECB'],
  [0, 420, 84, 80, '#B0DCC6'],
  [356, 520, 108, 84, '#A5D6BE'],
  [20, 575, 130, 60, '#9DD1B7'],
] as const;
const TREES = [
  [28, 262, 1],
  [52, 282, 0.8],
  [326, 336, 1],
  [300, 356, 0.75],
  [26, 440, 1.1],
  [330, 520, 1.1],
  [300, 545, 0.8],
  [180, 540, 0.9],
] as const;
const HOUSES = [
  [300, 260, '#3E95D6'],
  [20, 372, '#6C7BD8'],
  [258, 470, '#4DB596'],
] as const;
const CLOUDS = [
  [18, 130, 1.2],
  [296, 112, 1],
] as const;

function Scenery() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 356 560" preserveAspectRatio="none">
      <Defs>
        <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={Nature.skyHigh} />
          <Stop offset="0.5" stopColor="#D2ECEA" />
          <Stop offset="1" stopColor="#CBE9D7" />
        </LinearGradient>
      </Defs>
      <Rect width={356} height={560} fill="url(#sky)" />
      {HILLS.map(([cx, cy, rx, ry, fill]) => (
        <Ellipse key={cy} cx={cx} cy={cy} rx={rx} ry={ry} fill={fill} />
      ))}
      <Path d={ROAD} fill="none" stroke={Nature.trailEdge} strokeWidth={24} strokeLinecap="round" />
      <Path d={ROAD} fill="none" stroke={Nature.trail} strokeWidth={16} strokeLinecap="round" />
      {TREES.map(([x, y, s]) => (
        <G key={`${x}-${y}`} transform={`translate(${x} ${y}) scale(${s})`}>
          <Path d="M-2 0h4v-9h-4z" fill={Nature.trunk} />
          <Path d="M0-46L15-8h-30z" fill={Nature.pine} />
          <Path d="M0-46L15-8H0z" fill={Nature.pineDark} />
        </G>
      ))}
      {HOUSES.map(([x, y, roof]) => (
        <G key={y} transform={`translate(${x} ${y})`}>
          <Rect y={8} width={34} height={23} rx={3} fill={Nature.wall} />
          <Path d="M-5 11L17-8l22 19z" fill={roof} />
          <Rect x={13} y={17} width={9} height={14} rx={2} fill="#BFE3FB" />
        </G>
      ))}
      {CLOUDS.map(([x, y, s]) => (
        <G key={x} transform={`translate(${x} ${y}) scale(${s})`}>
          <Path d="M8 22a9 9 0 0 1 2-18 14 14 0 0 1 26-1 10 10 0 0 1 4 19z" fill={Nature.cloud} />
        </G>
      ))}
    </Svg>
  );
}

function Wave({ color }: { color: string }) {
  const reduced = useReducedMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (!reduced) p.set(withRepeat(withTiming(1, { duration: 1700 }), 5, false));
  }, [p, reduced]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.7 * (1 - p.get()),
    transform: [{ scale: 1 + p.get() }],
  }));
  if (reduced) return null;
  return (
    <Animated.View pointerEvents="none" style={[styles.wave, { borderColor: color }, style]} />
  );
}

/** Bản đồ đơn hàng: tối đa 4 chặng theo thứ tự từ dưới lên. Đặt trong khung có flex: 1. */
export function DeliveryMap({ stops }: { stops: MapStop[] }) {
  const theme = useTheme();
  const shadow = softShadow(theme.shadow, 'high');
  return (
    <View style={styles.map}>
      <View style={StyleSheet.absoluteFill} aria-hidden>
        <Scenery />
      </View>
      {stops.slice(0, SPOTS.length).map((stop, i) => {
        const spot = SPOTS[i]!;
        const done = stop.state === 'done';
        const now = stop.state === 'now';
        return (
          <View
            key={stop.label}
            accessible
            accessibilityLabel={`${stop.label}${done ? ', đã xong' : now ? ', đang ở đây' : ''}`}
            style={[
              styles.stop,
              { top: `${spot.y}%` },
              spot.flip
                ? { right: `${100 - spot.x}%`, flexDirection: 'row-reverse', marginRight: -30 }
                : { left: `${spot.x}%`, marginLeft: -30 },
            ]}
          >
            <View
              style={[
                styles.node,
                {
                  backgroundColor: done ? theme.successBright : now ? theme.primary : theme.card,
                  boxShadow: shadow,
                },
              ]}
            >
              {now ? <Wave color={theme.primary} /> : null}
              <Icon
                icon={done ? Check : stop.icon}
                color={done ? 'onSuccess' : now ? 'onPrimary' : 'primary'}
              />
            </View>
            <View style={[styles.label, { backgroundColor: theme.card }]}>
              <T kind="small" numberOfLines={2}>
                {stop.label}
              </T>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1, minHeight: 420, overflow: 'hidden' },
  stop: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: -30,
  },
  node: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  wave: { ...StyleSheet.absoluteFill, borderRadius: 30, borderWidth: 3 },
  label: { borderRadius: Radius.md, paddingHorizontal: 12, paddingVertical: 6, maxWidth: 180 },
});
