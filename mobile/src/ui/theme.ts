// Bộ giao diện Sương sớm: token màu, chữ, khoảng cách. Màn chỉ đọc màu qua useTheme().
import { createContext, createElement, useContext, type ReactNode } from 'react';

import { DEFAULT_THEME, paletteOf, type Palette, type ThemeId } from './palettes';

export {
  DEFAULT_THEME,
  PALETTES,
  THEME_IDS,
  THEME_LABELS,
  isThemeId,
  paletteOf,
  type Palette,
  type ThemeId,
} from './palettes';

export type ThemeColor = keyof Palette;

/**
 * Every component reads colours through useTheme(), never a hex, so an appearance theme is one token swap.
 * Wrap the app once: <ThemeProvider id={savedThemeId}>. Light only: do not read the phone's dark mode.
 */
const ThemeContext = createContext<Palette>(paletteOf(DEFAULT_THEME));
export const useTheme = () => useContext(ThemeContext);
export function ThemeProvider({ id, children }: { id: ThemeId; children: ReactNode }) {
  return createElement(ThemeContext.Provider, { value: paletteOf(id) }, children);
}

/**
 * Scenery for the journey maps: sky, clouds, blue-grey mountains, snow, pine and meadow greens,
 * rivers and sea. Cool tones only (Mệnh Thủy): no earthy yellow or brown, even for roofs and trunks.
 * Decoration only; text never sits directly on these without a white card behind it.
 */
export const Nature = {
  skyHigh: '#CFE8FC',
  sky: '#E4F2FD',
  skyLow: '#F1F8FE',
  cloud: '#FFFFFF',
  cloudShade: '#E3EFFA',
  farMountain: '#C3D8EC',
  mountain: '#A9C4DD',
  rock: '#93AFC9',
  rockDark: '#7E9CB8',
  snow: '#FFFFFF',
  snowShade: '#DCE9F5',
  pine: '#5FB395',
  pineDark: '#46987C',
  trunk: '#5E7A8C',
  meadow: '#C7EBD5',
  meadowDeep: '#ABDDBF',
  field: '#BDE8C9',
  fieldLine: '#9CD7AE',
  water: '#8ECDF3',
  waterDeep: '#6CB8EA',
  waterLight: '#D3ECFC',
  sea: '#78C0EE',
  seaDeep: '#4FA6E0',
  foam: '#FFFFFF',
  wall: '#FFFFFF',
  roof: '#6E92B8',
  roofTeal: '#4E9C8F',
  trail: '#FFFFFF',
  trailEdge: '#D2E1EE',
} as const;

/** Baloo 2 for headings (round, playful), Nunito for reading; both include Vietnamese glyphs. */
export const Fonts = {
  heading: 'Baloo2_800ExtraBold',
  headingSemi: 'Baloo2_700Bold',
  body: 'Nunito_500Medium',
  bodyBold: 'Nunito_800ExtraBold',
  label: 'Nunito_900Black',
} as const;

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const Radius = { sm: 12, md: 18, lg: 24, pill: 999 } as const;
export const IconSize = { sm: 18, md: 24, lg: 32, xl: 44 } as const;
export const MaxContentWidth = 560;

/** Soft UI depth: one blurred, tinted shadow instead of hard borders. */
export const softShadow = (color: string, lift: 'low' | 'high' = 'low') =>
  lift === 'low' ? `0px 4px 14px ${color}` : `0px 10px 28px ${color}`;
