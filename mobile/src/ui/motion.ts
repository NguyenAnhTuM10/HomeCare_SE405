// Bộ giao diện Sương sớm: thông số chuyển động và feel() (rung nhẹ trên máy thật).
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import type { WithSpringConfig } from 'react-native-reanimated';

/**
 * Motion tokens. One place for every spring, so the app moves with one personality:
 * quick and bouncy for touches, softer for things that appear.
 * Reanimated animations follow the system "reduce motion" setting by default; components
 * that loop or burst (confetti, bobbing) also check useReducedMotion() and stay still.
 */
export const Springs = {
  press: { damping: 14, stiffness: 420, mass: 0.6 } satisfies WithSpringConfig,
  pop: { damping: 9, stiffness: 260, mass: 0.7 } satisfies WithSpringConfig,
  gentle: { damping: 16, stiffness: 140 } satisfies WithSpringConfig,
  progress: { damping: 18, stiffness: 120 } satisfies WithSpringConfig,
};

export const Durations = { fast: 150, base: 260, slow: 600, celebrate: 1600 } as const;

/** Pressed buttons shrink a little; the layout around them never moves. */
export const PRESS_SCALE = 0.95;

type Feel = 'tap' | 'select' | 'success' | 'warning';

/** Light haptic feedback on phones; silently does nothing on the web. */
export function feel(kind: Feel) {
  if (Platform.OS === 'web') return;
  try {
    if (kind === 'tap') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    else if (kind === 'select') void Haptics.selectionAsync();
    else
      void Haptics.notificationAsync(
        kind === 'success'
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Warning,
      );
  } catch {
    // Haptics unavailable on this device.
  }
}
