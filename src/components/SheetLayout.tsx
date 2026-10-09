import type { ReactNode, Ref } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { makeStyles, useTheme } from '@/theme';

import { Emblem } from './Brand';

interface SheetLayoutProps {
  children: ReactNode;
  /** Content of the big circle; `'logo'` for the ManokTek logo, null for none */
  emblem?: ReactNode | 'logo' | null;
  /** Buttons on the orange band */
  left?: ReactNode;
  right?: ReactNode;
  /** Figma: tall band under the circle (dashboard, auth) or short band (settings) */
  band?: 'tall' | 'short';
  /** Pinned to the bottom of the screen (e.g. the Recent Notifications sheet) */
  footer?: ReactNode;
  /** Extra bottom space so the last content clears a pinned footer */
  footerSpace?: number;
  refreshing?: boolean;
  onRefresh?: () => void;
  scrollRef?: Ref<ScrollViewInstance>;
}

/**
 * The Figma screen frame: white status area, orange band, and a white sheet
 * with large rounded top corners. An optional circle (logo or avatar)
 * straddles the band and the sheet.
 */
export function SheetLayout({
  children,
  emblem = 'logo',
  left,
  right,
  band = 'tall',
  footer,
  footerSpace = 0,
  refreshing = false,
  onRefresh,
  scrollRef,
}: SheetLayoutProps) {
  const styles = useStyles();
  const { colors, radius, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const emblemSize = Math.round(Math.min(200, width * 0.48));
  const emblemTop = 20;
  const bandHeight = band === 'tall' ? 111 : 78;
  const sheetRadius = band === 'tall' ? radius.sheet : radius.pill;
  const hasEmblem = emblem !== null;
  const contentTop = hasEmblem ? Math.max(spacing.xl, emblemTop + emblemSize - bandHeight + spacing.lg) : spacing.xxxl;

  return (
    <View style={styles.fill}>
      <View style={{ height: insets.top, backgroundColor: colors.paper }} />
      <ScrollView
        ref={scrollRef}
        style={styles.fill}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: footerSpace + insets.bottom }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[colors.accent]}
              tintColor={colors.accent}
              progressBackgroundColor={colors.paper}
            />
          ) : undefined
        }
      >
        <View style={{ height: bandHeight + sheetRadius, backgroundColor: colors.brand }} />
        <View
          style={[
            styles.sheet,
            {
              marginTop: -sheetRadius,
              borderTopLeftRadius: sheetRadius,
              borderTopRightRadius: sheetRadius,
              paddingTop: contentTop,
            },
          ]}
        >
          {children}
        </View>

        {hasEmblem ? (
          <View style={[styles.emblemWrap, { top: emblemTop }]} pointerEvents="box-none">
            {emblem === 'logo' ? <Emblem size={emblemSize} /> : <Emblem size={emblemSize}>{emblem}</Emblem>}
          </View>
        ) : null}
        {left ? <View style={[styles.corner, styles.left, { top: emblemTop }]}>{left}</View> : null}
        {right ? <View style={[styles.corner, styles.right, { top: emblemTop }]}>{right}</View> : null}
      </ScrollView>
      {footer}
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: t.colors.background },
    sheet: {
      flexGrow: 1,
      backgroundColor: t.colors.background,
      paddingHorizontal: t.spacing.lg,
      paddingBottom: t.spacing.xl,
      gap: t.spacing.lg,
    },
    emblemWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
    corner: { position: 'absolute' },
    left: { left: 17 },
    right: { right: 17 },
  }),
);
