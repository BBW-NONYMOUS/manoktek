import { StyleSheet, View } from 'react-native';

import { Icon, PARAM_ICON, RISK_ICON, Text } from '@/components';
import { useT } from '@/i18n';
import type { RiskLevel } from '@/shared/risk';
import { elevation, makeStyles, useTheme } from '@/theme';

interface AmmoniaRiskCardProps {
  ammonia: string;
  ammoniaLevel: RiskLevel | null;
  ammoniaStatus: string;
  safeRange: string;
  updatedText: string;
}

/** Figma third card: fan disc · "MODERATE RISK" / "Ammonia Level: 22PPM". Details are read out by screen readers. */
export function AmmoniaRiskCard({
  ammonia,
  ammoniaLevel,
  ammoniaStatus,
  safeRange,
  updatedText,
}: AmmoniaRiskCardProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const key = ammoniaLevel ?? 'unknown';
  const c = colors.risk[ammoniaLevel ?? 'unknown'];
  const colored = ammoniaLevel !== null;
  return (
    <View
      style={styles.summaryWrap}
      accessible
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
      accessibilityLabel={[
        t(`risk.title.${key}`),
        t('home.ammoniaLevel', { value: ammonia }),
        ammoniaStatus,
        t('dashboard.safeRange', { range: safeRange }),
        updatedText,
      ].join('. ')}
    >
      <View style={styles.summaryCard}>
        <View style={[styles.disc, colored ? { backgroundColor: c.solid } : null]}>
          <Icon name={PARAM_ICON.ammonia} size={32} color={colored ? c.onSolid : colors.text} />
        </View>
        <View style={styles.summaryText}>
          <View style={styles.titleRow}>
            <Icon name={RISK_ICON[key]} size={22} color={colors.text} />
            <Text variant="heading" style={styles.riskTitle}>
              {t(`risk.title.${key}`)}
            </Text>
          </View>
          <Text variant="label" align="center">
            {t('home.ammoniaLevel', { value: ammonia })}
          </Text>
        </View>
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    summaryWrap: { gap: t.spacing.xs },
    summaryCard: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 88,
      paddingHorizontal: t.spacing.xl,
      paddingVertical: t.spacing.sm,
      gap: t.spacing.md,
      backgroundColor: t.colors.surface,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: t.radius.pill,
      ...elevation,
    },
    disc: {
      width: 50,
      height: 50,
      borderRadius: 25,
      backgroundColor: t.colors.paper,
      alignItems: 'center',
      justifyContent: 'center',
    },
    summaryText: { flex: 1, alignItems: 'center', gap: 2 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs },
    riskTitle: { fontSize: 20, lineHeight: 26 },
  }),
);
