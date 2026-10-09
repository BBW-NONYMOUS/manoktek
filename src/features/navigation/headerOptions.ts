import { useMemo } from 'react';

import { fonts, useTheme } from '@/theme';

/**
 * Native stack header styled like the Figma orange band, for screens that
 * have no Figma frame of their own (alert details, event log, admin tools).
 * Nested stacks do not inherit screenOptions, so every layout uses this.
 */
export function useStackHeaderOptions() {
  const { colors } = useTheme();
  return useMemo(
    () => ({
      headerStyle: { backgroundColor: colors.brand },
      headerTintColor: colors.onBrand,
      headerTitleStyle: { fontFamily: fonts.slabBold, fontSize: 20 },
      headerShadowVisible: false,
      contentStyle: { backgroundColor: colors.background },
    }),
    [colors],
  );
}
