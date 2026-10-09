import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { usePreferences } from '@/store/preferences';

import { buildTheme, type Theme } from './tokens';

export * from './tokens';

const ThemeContext = createContext<Theme>(buildTheme('light'));

/** Light/dark theme from the user's preference ("Same as phone" by default). */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const preference = usePreferences((s) => s.theme);
  const scheme = preference === 'system' ? (system === 'dark' ? 'dark' : 'light') : preference;
  const theme = useMemo(() => buildTheme(scheme), [scheme]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

/**
 * Memoised themed styles. Pass a module-level factory so its identity is
 * stable:  const useStyles = makeStyles((t) => StyleSheet.create({...}))
 */
export function makeStyles<T>(factory: (theme: Theme) => T) {
  return function useStyles(): T {
    const theme = useTheme();
    return useMemo(() => factory(theme), [theme]);
  };
}
