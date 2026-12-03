import { StyleSheet, View } from 'react-native';

import { useT } from '@/i18n';
import type { RiskLevel } from '@/shared/risk';
import { makeStyles, useTheme } from '@/theme';

import { Icon } from './Icon';
import { RISK_ICON } from './icons';
import { Text } from './Text';

interface RiskBannerProps {
  level: RiskLevel | null;
  /** Plain-language message, e.g. "Air is getting harmful (ammonia) — Rear section" */
  message: string;
  /** Optional secondary line, e.g. "Updated 2 min ago" */
  detail?: string;
  /** Override the headline (defaults to "Alert: High Risk Detected!") */
  title?: string;
}

/**
 * The Figma "Alert: … Risk Detected!" card: solid risk color, large icon on
 * the left, bold black text. Readable in bright sunlight in under 3 seconds.
 */
export function RiskBanner({ level, message, detail, title }: RiskBannerProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const key = level ?? 'unknown';
  const c = colors.risk[key];
  const heading = title ?? t(`alertPopup.title.${key}`);

  return (
    <View
      style={[styles.banner, { backgroundColor: c.solid }]}
      accessible
      accessibilityRole="summary"
      accessibilityLabel={`${heading}. ${message}. ${detail ?? ''}`}
      accessibilityLiveRegion="polite"
    >
      <Icon name={RISK_ICON[key]} size={72} color={c.onSolid} />
      <View style={styles.textCol}>
        <Text variant="heading" color={c.onSolid} align="center" style={styles.title}>
          {heading}
        </Text>
        <Text variant="label" color={c.onSolid} align="center" style={styles.message}>
          {message}
        </Text>
        {detail ? (
          <Text variant="caption" color={c.onSolid} align="center">
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.spacing.lg,
      paddingVertical: t.spacing.xl,
      paddingHorizontal: t.spacing.xl,
      borderRadius: t.radius.xl, // Figma alert cards: rounded rectangle, not a pill
      minHeight: 150,
    },
    textCol: { flex: 1, gap: t.spacing.xs },
    title: { fontSize: 23, lineHeight: 30 },
    message: { fontFamily: t.typography.heading.fontFamily },
  }),
);
