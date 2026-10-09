import { StyleSheet, View } from 'react-native';

import { useT } from '@/i18n';
import type { RiskLevel } from '@/shared/risk';
import { makeStyles, useTheme } from '@/theme';

import { Icon } from './Icon';
import { RISK_ICON } from './icons';
import { Text } from './Text';

interface RiskBadgeProps {
  level: RiskLevel | null;
  size?: 'sm' | 'md';
  /** "Low risk" (default) or just "Low" */
  short?: boolean;
}

/** Color + icon + text — never color alone (color-blind safe). */
export function RiskBadge({ level, size = 'md', short }: RiskBadgeProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const key = level ?? 'unknown';
  const c = colors.risk[key];
  const label = t(short ? `risk.level.${key}` : `risk.badge.${key}`);

  return (
    <View
      style={[styles.badge, size === 'sm' && styles.sm, { backgroundColor: c.bg }]}
      accessible
      accessibilityLabel={t('risk.a11y', { level: label })}
    >
      <Icon name={RISK_ICON[key]} size={size === 'sm' ? 16 : 18} color={c.fg} />
      <Text variant="label" color={c.fg}>
        {label}
      </Text>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    badge: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: t.spacing.xs,
      paddingHorizontal: t.spacing.sm + 2,
      paddingVertical: t.spacing.xs,
      borderRadius: t.radius.pill,
    },
    sm: { paddingHorizontal: t.spacing.sm, paddingVertical: 2 },
  }),
);
