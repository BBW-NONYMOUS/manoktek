import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Icon, RiskBadge, RISK_ICON, Text } from '@/components';
import type { AlertWithNode } from '@/data';
import { useThresholds } from '@/features/dashboard/hooks';
import { sectionName } from '@/features/dashboard/labels';
import { useT } from '@/i18n';
import { formatTime } from '@/lib/format';
import { makeStyles, useTheme } from '@/theme';

import { adviceForEvent } from './risk-events';

export function alertTitle(a: AlertWithNode, t: (k: string) => string): string {
  if (a.alert_type === 'health' && a.parameter) return t(`param.${a.parameter}`);
  return t(`alerts.type.${a.alert_type}`);
}

interface AlertRowProps {
  alert: AlertWithNode;
  onPress: () => void;
  onAcknowledge: () => void;
}

/** Parameter, risk, section, time, and an acknowledge action. */
export function AlertRow({ alert, onPress, onAcknowledge }: AlertRowProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const c = colors.risk[alert.risk_level];
  const unread = alert.status === 'unread';
  const title = alertTitle(alert, t);
  const where = [alert.node_location ? sectionName(alert.node_location) : null, alert.house_name]
    .filter(Boolean)
    .join(' · ');
  const thresholds = useThresholds();
  const { actionKey } = adviceForEvent(
    {
      alertType: alert.alert_type,
      parameter: alert.parameter,
      level: alert.risk_level,
      direction: null,
      value: alert.observed_value,
    },
    thresholds.data ?? [],
  );
  // Only advice we can stand behind: health alerts need a reading to know which way to act.
  const todo = actionKey && (alert.alert_type !== 'health' || alert.observed_value !== null) ? t(actionKey) : null;

  return (
    <View style={[styles.row, unread && styles.unread]}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={[
          unread ? t('alerts.unread') : t('alerts.acknowledged'),
          title,
          t(`risk.badge.${alert.risk_level}`),
          alert.is_critical ? t('alerts.critical') : '',
          alert.message,
          todo ? `${t('alerts.whatToDo')}: ${todo}` : '',
          where,
          formatTime(alert.created_at),
        ]
          .filter(Boolean)
          .join('. ')}
        style={({ pressed }) => [styles.main, pressed && styles.pressed]}
      >
        <View style={[styles.iconWrap, { backgroundColor: c.bg }]}>
          <Icon name={RISK_ICON[alert.risk_level]} size={24} color={c.fg} />
        </View>
        <View style={styles.text}>
          <View style={styles.titleRow}>
            <Text variant="bodyStrong" style={styles.flex} numberOfLines={1}>
              {title}
            </Text>
            <Text variant="caption" color="textMuted">
              {formatTime(alert.created_at)}
            </Text>
          </View>
          <View style={styles.badges}>
            <RiskBadge level={alert.risk_level} size="sm" short />
            {alert.is_critical ? (
              <View style={[styles.critical, { backgroundColor: colors.risk.high.solid }]}>
                <Text variant="label" color={colors.risk.high.onSolid}>
                  {t('alerts.critical')}
                </Text>
              </View>
            ) : null}
            {unread ? <View style={[styles.dot, { backgroundColor: colors.risk.high.solid }]} /> : null}
          </View>
          <Text numberOfLines={3}>{alert.message}</Text>
          {todo ? (
            <Text numberOfLines={2}>
              <Text variant="bodyStrong">{`${t('alerts.whatToDo')}: `}</Text>
              {todo}
            </Text>
          ) : null}
          <Text variant="caption" color="textMuted">
            {where}
          </Text>
        </View>
      </Pressable>
      {unread ? (
        <View style={styles.actions}>
          <Button label={t('alerts.acknowledge')} variant="secondary" icon="check" compact onPress={onAcknowledge} />
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    row: {
      backgroundColor: t.colors.surface,
      borderRadius: t.radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
      marginHorizontal: t.spacing.lg,
      marginBottom: t.spacing.sm,
      overflow: 'hidden',
    },
    unread: { borderLeftWidth: 4, borderLeftColor: t.colors.risk.high.solid },
    main: { flexDirection: 'row', gap: t.spacing.md, padding: t.spacing.md },
    pressed: { backgroundColor: t.colors.surfaceMuted },
    iconWrap: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    text: { flex: 1, gap: t.spacing.xs },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
    flex: { flex: 1 },
    badges: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
    critical: { paddingHorizontal: t.spacing.sm, paddingVertical: 2, borderRadius: t.radius.pill },
    dot: { width: 10, height: 10, borderRadius: 5 },
    actions: { paddingHorizontal: t.spacing.md, paddingBottom: t.spacing.md, alignItems: 'flex-end' },
  }),
);
