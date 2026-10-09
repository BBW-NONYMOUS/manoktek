import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, View, type DimensionValue } from 'react-native';

import { useT } from '@/i18n';
import { makeStyles, useTheme } from '@/theme';

interface SkeletonProps {
  height: number;
  width?: DimensionValue;
  radius?: number;
}

/** Pulsing placeholder (static when the user prefers reduced motion). */
export function Skeleton({ height, width = '100%', radius }: SkeletonProps) {
  const { colors, radius: r } = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.6));

  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (reduce || cancelled) return;
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
          Animated.timing(opacity, { toValue: 0.6, duration: 700, useNativeDriver: true }),
        ]),
      );
      loop.start();
    });
    return () => {
      cancelled = true;
      loop?.stop();
    };
  }, [opacity]);

  return (
    <Animated.View style={{ height, width, borderRadius: radius ?? r.md, backgroundColor: colors.skeleton, opacity }} />
  );
}

/** Dashboard-shaped loading state. */
export function DashboardSkeleton() {
  const t = useT();
  const styles = useStyles();
  return (
    <View style={styles.col} accessible accessibilityLabel={t('common.loading')} accessibilityRole="progressbar">
      <Skeleton height={112} radius={24} />
      <Skeleton height={48} />
      <Skeleton height={150} />
      <Skeleton height={150} />
      <Skeleton height={150} />
    </View>
  );
}

export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  const t = useT();
  const styles = useStyles();
  return (
    <View style={styles.col} accessible accessibilityLabel={t('common.loading')} accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={76} />
      ))}
    </View>
  );
}

const useStyles = makeStyles((t) => StyleSheet.create({ col: { gap: t.spacing.md } }));
