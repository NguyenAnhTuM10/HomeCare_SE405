// Bộ giao diện Sương sớm: phép tính cho gradient và tia sáng quanh nút chính.
/** Pure helpers for the main button's gradient and light sweep (no React Native, tested with node --test). */

/**
 * End points of a CSS `linear-gradient(<angle>deg, …)` on a w×h box, in box pixels. The gradient line passes
 * through the centre and is long enough that the corners get exactly the first and last colour (as in CSS).
 */
export function cssGradientLine(angleDeg: number, w: number, h: number) {
  const a = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  const cx = w / 2;
  const cy = h / 2;
  return { x1: cx - dx * half, y1: cy - dy * half, x2: cx + dx * half, y2: cy + dy * half };
}

/** Length of a pill outline (a rectangle whose radius is half its height). */
export function pillPerimeter(w: number, h: number) {
  const r = Math.min(h, w) / 2;
  return 2 * (w - 2 * r) + 2 * (h - 2 * r) + 2 * Math.PI * r;
}

/** Timing of the light sweep: one lap, then a rest (owner's choice, 27/11/2026). */
export const SWEEP_LAP_MS = 900;
export const SWEEP_REST_MS = 2500;

/**
 * Opacity of a streak layer at lap progress p (0..1): quick fade in, fade out at the end, hidden at rest (p = 1).
 * A worklet: `useAnimatedProps` calls it on the UI thread. Without the directive iOS/Android crash the app
 * the moment a main button with the sweep appears (web runs worklets on the JS thread, so it never showed there).
 */
export function sweepOpacity(p: number, peak: number) {
  'worklet';
  if (p <= 0 || p >= 1) return 0;
  return peak * Math.min(1, p / 0.03, (1 - p) / 0.04);
}

/** Dash offset that puts the head of a streak of length `d` at lap progress p on a path of length `perimeter`. Worklet, see above. */
export function sweepOffset(p: number, d: number, perimeter: number) {
  'worklet';
  return d - p * perimeter;
}
