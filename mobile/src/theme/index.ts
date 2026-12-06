/**
 * Design tokens. Dark is the default; light and "follow the system" come from Settings.
 * Screens get colors through `useColors()` / `makeStyles()` so they restyle when the theme changes.
 * The reader and video player always use the dark palette (`colors`).
 */
import { DarkTheme, DefaultTheme, type Theme } from '@react-navigation/native';
import { useColorScheme } from 'react-native';
import { useSettings } from '../store/settings';

export const darkColors = {
  bg: '#0d0f14',
  surface: '#161a22',
  surfaceAlt: '#1f2430',
  border: '#2a303d',
  text: '#eef0f5',
  textMuted: '#9099ab',
  textFaint: '#5d6577',
  accent: '#ff6b4a',
  accentSoft: 'rgba(255, 107, 74, 0.15)',
  onAccent: '#ffffff',
  success: '#3ecf8e',
  warning: '#f5b84a',
  danger: '#ef4f5b',
  /** Badges and scrims drawn over images: dark in both themes. */
  overlay: 'rgba(8, 9, 12, 0.88)',
  skeleton: '#1d222c',
  skeletonHighlight: '#272d39',
};

export type Colors = typeof darkColors;

export const lightColors: Colors = {
  bg: '#f5f6fa',
  surface: '#ffffff',
  surfaceAlt: '#e9ecf2',
  border: '#d9dde6',
  text: '#141821',
  textMuted: '#596173',
  textFaint: '#959cad',
  accent: '#e4502f',
  accentSoft: 'rgba(228, 80, 47, 0.12)',
  onAccent: '#ffffff',
  success: '#1c9a64',
  warning: '#b97c0c',
  danger: '#d23845',
  overlay: 'rgba(8, 9, 12, 0.78)',
  skeleton: '#e2e6ee',
  skeletonHighlight: '#eef1f6',
};

/** Fixed dark palette for the reader / player chrome. */
export const colors = darkColors;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 6, md: 10, lg: 16, pill: 999 } as const;

export const font = {
  xs: 11,
  sm: 13,
  md: 15,
  lg: 18,
  xl: 22,
  xxl: 28,
} as const;

/** True when the dark palette is active (setting, or the system when set to "system"). */
export function useIsDark(): boolean {
  const pref = useSettings((s) => s.theme);
  const system = useColorScheme();
  return pref === 'system' ? system !== 'light' : pref === 'dark';
}

export function useColors(): Colors {
  return useIsDark() ? darkColors : lightColors;
}

/** `const useStyles = makeStyles((c) => StyleSheet.create({...}))`, then `const styles = useStyles()`. */
export function makeStyles<T>(factory: (c: Colors) => T): () => T {
  const cache = new Map<Colors, T>();
  return function useStyles() {
    const c = useColors();
    let styles = cache.get(c);
    if (!styles) {
      styles = factory(c);
      cache.set(c, styles);
    }
    return styles;
  };
}

export function navThemeFor(c: Colors, dark: boolean): Theme {
  const base = dark ? DarkTheme : DefaultTheme;
  return {
    ...base,
    dark,
    colors: {
      ...base.colors,
      primary: c.accent,
      background: c.bg,
      card: c.surface,
      text: c.text,
      border: c.border,
      notification: c.accent,
    },
  };
}
