// Bộ giao diện Sương sớm: 4 bộ màu, mặc định "Biển sâu" (xanh dương) đã chốt với lead.
/**
 * Four ready accents on one shared base. Pure data (no React Native), so scripts/check-contrast.mjs can load it.
 * Making a new accent: add an id, copy the closest block, change the hexes, then run the contrast script.
 */

export const THEME_IDS = ['suong-som', 'bien-sau', 'ho-bang', 'chang-vang'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

/** Look of a new install. */
export const DEFAULT_THEME: ThemeId = 'bien-sau';

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === 'string' && (THEME_IDS as readonly string[]).includes(v);
}

/** Same in every theme. */
const base = {
  text: '#0E2A47',
  textSecondary: '#4C6683',
  background: '#F3F9FE',
  backgroundElement: '#E7F2FC',
  backgroundSelected: '#D7E9F8',
  card: '#FFFFFF',
  border: '#DCEAF6',
  success: '#1E7A5C',
  successBright: '#8EDDC4',
  onSuccess: '#0B3B2E',
  successSoft: '#E3F7EF',
  warning: '#B42F45',
  warningBright: '#F7B6C1',
  onWarning: '#4A0F1B',
  warningSoft: '#FCE9EC',
  shadow: 'rgba(31, 111, 184, 0.14)',
  scrim: 'rgba(14, 42, 71, 0.45)',
} as const;

/** What a theme decides. */
type Accent = {
  /** Text, icons, selected chips on white or misty background. */
  primary: string;
  onPrimary: string;
  /** Tinted card and chip background. */
  primarySoft: string;
  /** Face of the main button and path nodes. */
  accent: string;
  accentPressed: string;
  onAccent: string;
  /** Decoration (streak drop, rings, badge); never text. */
  aqua: string;
  /** Question card background ('transparent' = plain page, as in Sương sớm). */
  questionBg: string;
  questionText: string;
  /** Keyword highlight behind words of the question ('transparent' = none). */
  marker: string;
  tagBg: string;
  tagText: string;
  /** Border of small pills. */
  pillBorder: string;
  /** Main button face: three stops of a 135° gradient. Two-stop themes use the midpoint. */
  gradientFrom: string;
  gradientMid: string;
  gradientTo: string;
  /** Text and spinner on the gradient: navy in every theme. */
  onGradient: string;
};

const make = (accent: Accent) => ({ ...base, ...accent });

export const PALETTES = {
  'suong-som': make({
    primary: '#1F6FB8',
    onPrimary: '#FFFFFF',
    primarySoft: '#E3F1FC',
    accent: '#7CC4F5',
    accentPressed: '#68B6EC',
    onAccent: '#0B2540',
    aqua: '#3E95D6',
    questionBg: 'transparent',
    questionText: '#0E2A47',
    marker: 'transparent',
    tagBg: '#E3F1FC',
    tagText: '#1F6FB8',
    pillBorder: 'transparent',
    gradientFrom: '#5DB2EF',
    gradientMid: '#8ECBF5',
    gradientTo: '#BFE3FB',
    onGradient: '#0B2540',
  }),
  'bien-sau': make({
    primary: '#1A5FA6',
    onPrimary: '#FFFFFF',
    primarySoft: '#E3F1FC',
    accent: '#1A5FA6',
    accentPressed: '#154E89',
    onAccent: '#FFFFFF',
    aqua: '#3E95D6',
    questionBg: '#E3F1FC',
    questionText: '#0B3D73',
    marker: '#BFE3FB',
    tagBg: '#FFFFFF',
    tagText: '#17549A',
    pillBorder: '#DCEAF6',
    gradientFrom: '#3E95D6',
    gradientMid: '#7CC4F5',
    gradientTo: '#BFE3FB',
    onGradient: '#0B2540',
  }),
  'ho-bang': make({
    primary: '#0E6E7A',
    onPrimary: '#FFFFFF',
    primarySoft: '#E2F5F4',
    accent: '#0E6E7A',
    accentPressed: '#0B5A64',
    onAccent: '#FFFFFF',
    aqua: '#2FA7B3',
    questionBg: '#E2F5F4',
    questionText: '#0B4650',
    marker: '#A8EBE6',
    tagBg: '#FFFFFF',
    tagText: '#0B5560',
    pillBorder: '#CDEBE8',
    gradientFrom: '#34A7A0',
    gradientMid: '#6EC9C3',
    gradientTo: '#A8EBE6',
    onGradient: '#0B2540',
  }),
  'chang-vang': make({
    primary: '#3D4DB0',
    onPrimary: '#FFFFFF',
    primarySoft: '#EEF0FD',
    accent: '#3D4DB0',
    accentPressed: '#313E94',
    onAccent: '#FFFFFF',
    aqua: '#6C7BD8',
    questionBg: '#EEF0FD',
    questionText: '#26306F',
    marker: '#CBD2F8',
    tagBg: '#FFFFFF',
    tagText: '#2E3A8C',
    pillBorder: '#DDE1FA',
    gradientFrom: '#8A8FF2',
    gradientMid: '#B0B5F6',
    gradientTo: '#D6DBFA',
    onGradient: '#0B2540',
  }),
} as const;

export type Palette = (typeof PALETTES)['suong-som'];

/** Names for the picker. */
export const THEME_LABELS: Record<ThemeId, string> = {
  'suong-som': 'Sương sớm',
  'bien-sau': 'Biển sâu',
  'ho-bang': 'Hồ băng',
  'chang-vang': 'Chạng vạng',
};

/** Palette of a saved id; anything unknown (e.g. from a newer build) shows the default. */
export function paletteOf(id: unknown): Palette {
  return PALETTES[isThemeId(id) ? id : DEFAULT_THEME];
}
