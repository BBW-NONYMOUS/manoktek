import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';

import { makeStyles, useTheme } from '@/theme';

interface ScreenProps {
  children: ReactNode;
  /** Scrollable content (default) or a plain view (for lists that scroll themselves). */
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Safe-area edges to pad. Tab screens with a header need none. */
  edges?: Edge[];
}

export function Screen({ children, scroll = true, refreshing = false, onRefresh, edges = [] }: ScreenProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const pad = {
    paddingTop: edges.includes('top') ? insets.top : 0,
    paddingBottom: edges.includes('bottom') ? insets.bottom : 0,
  };

  if (!scroll) return <View style={[styles.fill, styles.content, pad]}>{children}</View>;

  return (
    <ScrollView
      style={styles.fill}
      contentContainerStyle={[styles.content, styles.scrollContent, pad]}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
            progressBackgroundColor={colors.surface}
          />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: t.colors.background },
    content: { padding: t.spacing.lg, gap: t.spacing.lg },
    scrollContent: { paddingBottom: t.spacing.xxxl },
  }),
);
