import { StyleSheet, View } from 'react-native';

import { useT } from '@/i18n';
import { formatNumber, UNIT } from '@/lib/format';
import type { Direction, Parameter, RiskLevel } from '@/shared/risk';
import { issueKey } from '@/shared/risk';
import { elevation, makeStyles, useTheme } from '@/theme';

import { Icon } from './Icon';
import { PARAM_ICON, RISK_ICON } from './icons';
import { Text } from './Text';

interface ParameterCardProps {
  parameter: Parameter;
  value: number | null;
  belowDetection?: boolean;
  level: RiskLevel | null;
  direction: Direction | null;
  safeRange: string;
  updatedText: string;
  stale?: boolean;
}

/**
 * Figma dashboard reading card: icon disc · big value │ "Temperature Target:
 * 22°C – 26°C". The icon disc takes the risk color, and a plain-language
 * status line with a risk icon appears under the card (never color alone).
 */
export function ParameterCard({
  parameter,
  value,
  belowDetection,
  level,
  direction,
  safeRange,
  updatedText,
  stale,
}: ParameterCardProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const key = level ?? 'unknown';
  const c = colors.risk[key];
  const number = formatNumber(parameter, value, belowDetection);
  const isBelow = number === t('dashboard.belowDetection');
  const showUnit = value !== null && !isBelow;
  const status = direction ? t(issueKey(parameter, direction)) : t('dashboard.noReading');
  const unitText = t(`param.unit.${parameter}`);
  const alarming = level === 'moderate' || level === 'high';

  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityLabel={[
        t(`param.${parameter}`),
        showUnit ? `${number} ${unitText}` : number,
        status,
        t(`risk.badge.${key}`),
        t('dashboard.safeRange', { range: safeRange }),
        updatedText,
      ].join('. ')}
    >
      <View style={styles.card}>
        <View style={[styles.disc, alarming ? { backgroundColor: c.solid } : null]}>
          <Icon name={PARAM_ICON[parameter]} size={30} color={alarming ? c.onSolid : colors.text} />
        </View>
        <View style={styles.valueCol}>
          <View style={styles.valueRow}>
            <Text variant={isBelow ? 'bodyStrong' : 'reading'} numberOfLines={1} adjustsFontSizeToFit>
              {number}
            </Text>
            {showUnit ? <Text variant="heading">{UNIT[parameter]}</Text> : null}
          </View>
        </View>
        <View style={styles.divider} />
        <View style={styles.targetCol}>
          <Text variant="label" align="center">
            {t('home.target', { param: t(`param.${parameter}`) })}
          </Text>
          <Text variant="label" align="center">
            {safeRange}
          </Text>
        </View>
      </View>
      <View style={styles.statusRow}>
        <Icon name={RISK_ICON[key]} size={18} color={c.fg} />
        <Text variant="label" color={level && level !== 'low' ? c.fg : 'text'} style={styles.statusText}>
          {status}
        </Text>
        <Text variant="caption" color={stale ? colors.risk.moderate.fg : 'textMuted'}>
          {updatedText}
        </Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    wrap: { gap: t.spacing.xs },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 88,
      paddingHorizontal: t.spacing.lg + 4,
      paddingVertical: t.spacing.sm,
      gap: t.spacing.sm,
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
    valueCol: { flex: 1, alignItems: 'center' },
    valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
    divider: { width: 1, alignSelf: 'stretch', marginVertical: t.spacing.xs, backgroundColor: t.colors.text },
    targetCol: { flex: 1.45, gap: 0 },
    statusRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: t.spacing.xs,
      paddingHorizontal: t.spacing.xl,
    },
    statusText: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
    flex: { flex: 1 },
  }),
);
