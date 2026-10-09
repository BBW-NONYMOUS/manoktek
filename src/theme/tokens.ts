/**
 * ManokTek design tokens — the single source of truth for color, spacing,
 * radius and typography in light and dark themes.
 *
 * Source: the ManokTek Figma file (Colors / Fonts sections and screens).
 *   brand     #F0AC5F  orange header band, Get Started background
 *   surface   #F2D6B6  peach cards, inputs, menu rows
 *   border    #DA8F3A  card outlines, avatar ring, primary button fill
 *   accent    #C9731C  Skip / Next / Get Started text, side-menu outline
 *   risk      #25BD2F low · #EAFF71 moderate · #D43737 high (black text)
 *   type      Roboto Slab (headers) · Open Sans (sub-headers, long text)
 *             · Inter (controls, cards, numbers)
 *
 * Deliberate deviations from Figma, all for WCAG AA (≥ 4.5:1 at body size):
 *   - High risk red is #D73C3C (Figma #D43737 gives 4.4:1 with black text).
 *   - Small link text uses `link` (#8F4A06) instead of #DA8F3A, and muted
 *     text uses #5C4A38 instead of #7D7C7C (both < 3:1 on peach).
 *   - Readings are ≥ 32sp and body text ≥ 16sp (spec minimums; Figma uses
 *     23px / 15px).
 *
 * Components never use raw hex codes; everything goes through these tokens.
 */

import type { TextStyle } from 'react-native';

import type { Parameter, RiskLevel } from '@/shared/risk';

export interface RiskColors {
  fg: string; // text/icon on `bg`
  bg: string; // tinted surface (cards, badges)
  solid: string; // strong fill (alert cards, banner)
  onSolid: string; // text/icon on `solid`
  band: string; // translucent chart band
}

export interface Palette {
  /** Page background (the white "sheet") */
  background: string;
  /** Orange header band behind the sheet */
  brand: string;
  onBrand: string;
  /** Peach cards, inputs and menu rows */
  surface: string;
  surfaceMuted: string;
  /** Plain white surface (side menu panel, secondary buttons) */
  paper: string;
  border: string;
  text: string;
  textMuted: string;
  /** Input placeholder text (large inputs only) */
  placeholder: string;
  primary: string;
  onPrimary: string;
  primaryMuted: string;
  /** Large orange display text (Skip, Next, Get Started) */
  accent: string;
  /** Small link text (View all notification, Forgot password) */
  link: string;
  /** Side-menu account links */
  info: string;
  danger: string;
  overlay: string;
  skeleton: string;
  shadow: string;
  toggle: { on: string; off: string; knob: string; outline: string };
  risk: Record<RiskLevel | 'unknown', RiskColors>;
  status: {
    online: RiskColors;
    offline: RiskColors;
    fault: RiskColors;
    syncing: RiskColors;
  };
  chart: {
    line: Record<Parameter, string>;
    range: string;
    grid: string;
    axis: string;
    threshold: string;
    plot: string;
  };
  /** Soft blobs behind About / Help */
  glow: [string, string];
}

const light: Palette = {
  background: '#FFFFFF',
  brand: '#F0AC5F',
  onBrand: '#000000',
  surface: '#F2D6B6',
  surfaceMuted: '#F8E7D3',
  paper: '#FFFFFF',
  border: '#DA8F3A',
  text: '#000000',
  textMuted: '#5C4A38',
  placeholder: '#6E6259',
  primary: '#E0A058', // Figma: #DA8F3A at 85% over white
  onPrimary: '#000000',
  primaryMuted: '#F8E7D3',
  accent: '#C9731C',
  link: '#8F4A06',
  info: '#005FA8',
  danger: '#B00003',
  overlay: 'rgba(255, 255, 255, 0.55)',
  skeleton: '#F4E2CC',
  shadow: '#000000',
  toggle: { on: '#25BD2F', off: '#D9D9D9', knob: '#F4F4F4', outline: '#000000' },
  risk: {
    low: { fg: '#14641A', bg: '#DBF5DD', solid: '#25BD2F', onSolid: '#000000', band: 'rgba(37, 189, 47, 0.12)' },
    moderate: { fg: '#5A5000', bg: '#F8FFCF', solid: '#EAFF71', onSolid: '#000000', band: 'rgba(214, 196, 0, 0.16)' },
    high: { fg: '#9A1F18', bg: '#FBE1DE', solid: '#D73C3C', onSolid: '#000000', band: 'rgba(215, 60, 60, 0.12)' },
    unknown: { fg: '#4A4540', bg: '#EEEAE4', solid: '#BDB5AB', onSolid: '#000000', band: 'rgba(120, 110, 100, 0.1)' },
  },
  status: {
    online: { fg: '#14641A', bg: '#DBF5DD', solid: '#25BD2F', onSolid: '#000000', band: '' },
    offline: { fg: '#4A4540', bg: '#EEEAE4', solid: '#BDB5AB', onSolid: '#000000', band: '' },
    fault: { fg: '#9A1F18', bg: '#FBE1DE', solid: '#D73C3C', onSolid: '#000000', band: '' },
    syncing: { fg: '#1D4E7A', bg: '#DCEAF7', solid: '#5B9BD5', onSolid: '#000000', band: '' },
  },
  chart: {
    line: { temperature: '#C98A3E', humidity: '#4A78B5', ammonia: '#4D4D4D' },
    range: 'rgba(0, 0, 0, 0.07)',
    grid: '#DDDDDD',
    axis: '#4D4D4D',
    threshold: '#DA8F3A',
    plot: '#F4F4F2',
  },
  glow: ['#FBC7A8', '#F8DAB8'],
};

const dark: Palette = {
  background: '#17120D',
  brand: '#9A5E1E',
  onBrand: '#FFFFFF',
  surface: '#33261A',
  surfaceMuted: '#2A2016',
  paper: '#211910',
  border: '#C98A3E',
  text: '#F7EEE4',
  textMuted: '#D2BEA8',
  placeholder: '#B8A592',
  primary: '#F0AC5F',
  onPrimary: '#000000',
  primaryMuted: '#3A2B1C',
  accent: '#F0AC5F',
  link: '#F6C68E',
  info: '#8CC8FF',
  danger: '#FF9A93',
  overlay: 'rgba(0, 0, 0, 0.55)',
  skeleton: '#3A2C1F',
  shadow: '#000000',
  toggle: { on: '#25BD2F', off: '#4A4038', knob: '#8E8076', outline: '#000000' },
  risk: {
    low: { fg: '#93DAA6', bg: '#173322', solid: '#25BD2F', onSolid: '#000000', band: 'rgba(37, 189, 47, 0.16)' },
    moderate: { fg: '#EEF59A', bg: '#33310B', solid: '#EAFF71', onSolid: '#000000', band: 'rgba(234, 255, 113, 0.14)' },
    high: { fg: '#FFA69D', bg: '#3D1714', solid: '#D73C3C', onSolid: '#000000', band: 'rgba(215, 60, 60, 0.18)' },
    unknown: { fg: '#C9C0B6', bg: '#2C2620', solid: '#BDB5AB', onSolid: '#000000', band: 'rgba(200, 190, 180, 0.1)' },
  },
  status: {
    online: { fg: '#93DAA6', bg: '#173322', solid: '#25BD2F', onSolid: '#000000', band: '' },
    offline: { fg: '#C9C0B6', bg: '#2C2620', solid: '#BDB5AB', onSolid: '#000000', band: '' },
    fault: { fg: '#FFA69D', bg: '#3D1714', solid: '#D73C3C', onSolid: '#000000', band: '' },
    syncing: { fg: '#9CC8F0', bg: '#14283B', solid: '#5B9BD5', onSolid: '#000000', band: '' },
  },
  chart: {
    line: { temperature: '#F0AC5F', humidity: '#8DB6EA', ammonia: '#D9D2CA' },
    range: 'rgba(255, 255, 255, 0.08)',
    grid: '#3D3127',
    axis: '#D2BEA8',
    threshold: '#F0AC5F',
    plot: '#211910',
  },
  glow: ['#4A2E1A', '#3A2616'],
};

export const palettes = { light, dark } as const;

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;

/**
 * Figma radii: 50 for pill cards / inputs, 45 for the white sheet, 30 for
 * settings sections, 20 for tiles and buttons, 15 for the Return button.
 */
export const radius = { sm: 8, md: 15, lg: 20, xl: 30, sheet: 45, pill: 50, round: 999 } as const;

/** Minimum touch target (dp) — farmers may have wet or dirty hands. */
export const touchTarget = 48;

/** Drop shadow used on Figma cards, inputs and buttons (0 4 4 rgba(0,0,0,.25)). */
export const elevation = {
  shadowColor: '#000000',
  shadowOpacity: 0.25,
  shadowRadius: 4,
  shadowOffset: { width: 0, height: 4 },
  elevation: 4,
} as const;

/** Loaded in app/_layout.tsx (one file per weight, so unused weights are not bundled). */
export const fonts = {
  slabSemiBold: 'RobotoSlab_600SemiBold',
  slabBold: 'RobotoSlab_700Bold',
  sansLight: 'OpenSans_300Light',
  sans: 'OpenSans_400Regular',
  sansBold: 'OpenSans_700Bold',
  sansBoldItalic: 'OpenSans_700Bold_Italic',
  ui: 'Inter_400Regular',
  uiLightItalic: 'Inter_300Light_Italic',
  uiMedium: 'Inter_500Medium',
  uiSemiBold: 'Inter_600SemiBold',
  uiBold: 'Inter_700Bold',
  uiBoldItalic: 'Inter_700Bold_Italic',
  uiExtraBold: 'Inter_800ExtraBold',
} as const;

/**
 * Type scale. Custom fonts carry their own weight (no `fontWeight`, which
 * would make Android fall back to Roboto). Font scaling stays on.
 */
export const typography = {
  reading: { fontFamily: fonts.uiExtraBold, fontSize: 32, lineHeight: 40, fontVariant: ['tabular-nums'] },
  display: { fontFamily: fonts.slabSemiBold, fontSize: 28, lineHeight: 36 },
  title: { fontFamily: fonts.slabBold, fontSize: 24, lineHeight: 31 },
  heading: { fontFamily: fonts.uiExtraBold, fontSize: 19, lineHeight: 25 },
  subheading: { fontFamily: fonts.sansBold, fontSize: 19, lineHeight: 25 },
  lead: { fontFamily: fonts.sansLight, fontSize: 22, lineHeight: 29 },
  row: { fontFamily: fonts.sans, fontSize: 21, lineHeight: 28 },
  button: { fontFamily: fonts.uiMedium, fontSize: 18, lineHeight: 23 },
  body: { fontFamily: fonts.ui, fontSize: 16, lineHeight: 22 },
  bodyStrong: { fontFamily: fonts.uiSemiBold, fontSize: 16, lineHeight: 22 },
  label: { fontFamily: fonts.uiSemiBold, fontSize: 15, lineHeight: 20 },
  caption: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 19 },
} satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof typography;

export interface Theme {
  scheme: 'light' | 'dark';
  colors: Palette;
  spacing: typeof spacing;
  radius: typeof radius;
  typography: typeof typography;
  touchTarget: number;
}

export function buildTheme(scheme: 'light' | 'dark'): Theme {
  return { scheme, colors: palettes[scheme], spacing, radius, typography, touchTarget };
}
