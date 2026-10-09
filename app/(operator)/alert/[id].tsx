import { useLocalSearchParams } from 'expo-router';
import { Alert, StyleSheet, View } from 'react-native';

import { Button, Card, EmptyState, Icon, ListSkeleton, RiskBadge, RISK_ICON, Screen, Text } from '@/components';
import { ApiError } from '@/data';
import { alertTitle } from '@/features/alerts/AlertRow';
import { useAcknowledge, useAlert } from '@/features/alerts/hooks';
import { useThresholds } from '@/features/dashboard/hooks';
import { sectionName } from '@/features/dashboard/labels';
import { useT } from '@/i18n';
import { formatDateTime, formatValue } from '@/lib/format';
import { actionKey, bandsFor, classifyValue } from '@/shared/risk';
import { makeStyles, useTheme } from '@/theme';

/** Deep-link target for push notifications: manoktek://alert/<id> */
export default function AlertDetailScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Number(params.id);
  const alert = useAlert(id);
  const thresholds = useThresholds();
  const ack = useAcknowledge();

  if (alert.isPending) {
    return (
      <Screen>
        <ListSkeleton rows={3} />
      </Screen>
    );
  }
  if (alert.error || !alert.data) {
    return (
      <Screen>
        <EmptyState
          tone={alert.error ? 'error' : 'neutral'}
          icon="bell-off-outline"
          title={alert.error ? t('common.errorTitle') : t('alerts.notFound')}
          message={alert.error?.message}
          actionLabel={alert.error ? t('common.retry') : undefined}
          onAction={alert.error ? () => alert.refetch() : undefined}
        />
      </Screen>
    );
  }

  const a = alert.data;
  const c = colors.risk[a.risk_level];

  // What to do: health alerts get parameter-specific advice; conflicts get the conflict advice.
  let action: string | null = null;
  if (a.alert_type === 'conflict') action = t('action.conflict');
  else if (a.alert_type === 'health' && a.parameter && a.observed_value !== null && thresholds.data) {
    const { direction } = classifyValue(a.observed_value, bandsFor(a.parameter, thresholds.data));
    action = t(actionKey(a.parameter, direction === 'ok' ? 'high' : direction, a.risk_level));
  }

  return (
    <Screen>
      <View style={[styles.hero, { backgroundColor: c.bg }]}>
        <Icon name={RISK_ICON[a.risk_level]} size={36} color={c.fg} />
        <View style={styles.flex}>
          <Text variant="title" color={c.fg} accessibilityRole="header">
            {alertTitle(a, t)}
          </Text>
          <View style={styles.badges}>
            <RiskBadge level={a.risk_level} />
            {a.is_critical ? (
              <View style={[styles.critical, { backgroundColor: colors.risk.high.solid }]}>
                <Text variant="label" color={colors.risk.high.onSolid}>
                  {t('alerts.critical')}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>

      <Card style={styles.gap}>
        <Text variant="bodyStrong">{a.message}</Text>
        <InfoRow label={t('alerts.section')} value={sectionName(a.node_location)} />
        <InfoRow label={t('alerts.house')} value={a.house_name ?? t('common.dash')} />
        <InfoRow label={t('alerts.time')} value={formatDateTime(a.created_at)} />
        {a.parameter && a.observed_value !== null ? (
          <InfoRow label={t('alerts.measured')} value={formatValue(a.parameter, a.observed_value)} />
        ) : null}
      </Card>

      {action ? (
        <Card style={styles.gap}>
          <Text variant="heading">{t('alerts.whatToDo')}</Text>
          <Text>{action}</Text>
        </Card>
      ) : null}

      {a.status === 'unread' ? (
        <Button
          label={t('alerts.acknowledge')}
          icon="check"
          loading={ack.isPending}
          onPress={() =>
            ack.mutate(a.id, {
              onError: (e) => Alert.alert(t('common.errorTitle'), e instanceof ApiError ? e.message : String(e)),
            })
          }
          fullWidth
        />
      ) : (
        <View style={styles.seen} accessible>
          <Icon name="check-circle" size={20} color={colors.status.online.fg} />
          <Text variant="bodyStrong" color={colors.status.online.fg}>
            {t('alerts.acknowledged')}
            {a.acknowledged_at ? ` · ${formatDateTime(a.acknowledged_at)}` : ''}
          </Text>
        </View>
      )}
    </Screen>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.info} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text color="textMuted">{label}</Text>
      <Text variant="bodyStrong" style={styles.infoValue}>
        {value}
      </Text>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    flex: { flex: 1 },
    hero: {
      flexDirection: 'row',
      gap: t.spacing.md,
      padding: t.spacing.lg,
      borderRadius: t.radius.xl,
      alignItems: 'flex-start',
    },
    badges: { flexDirection: 'row', gap: t.spacing.sm, marginTop: t.spacing.sm, flexWrap: 'wrap' },
    critical: { paddingHorizontal: t.spacing.sm, paddingVertical: 4, borderRadius: t.radius.pill },
    gap: { gap: t.spacing.md },
    info: { flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing.md },
    infoValue: { flexShrink: 1, textAlign: 'right' },
    seen: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, justifyContent: 'center', minHeight: 48 },
  }),
);
