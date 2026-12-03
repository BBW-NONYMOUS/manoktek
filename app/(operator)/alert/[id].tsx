import { useLocalSearchParams } from 'expo-router';
import { Alert, StyleSheet, View } from 'react-native';

import { Button, Card, EmptyState, Icon, ListSkeleton, RiskBadge, RISK_ICON, Screen, Text } from '@/components';
import { ApiError } from '@/data';
import { alertTitle } from '@/features/alerts/AlertRow';
import { useAcknowledge, useAlert } from '@/features/alerts/hooks';
import { isDirectDevice } from '@/features/alerts/local-alerts';
import {
  adviceForEvent,
  eventKey,
  observeNodes,
  observeSample,
  type LiveObservation,
} from '@/features/alerts/risk-events';
import { useBle } from '@/features/ble/useBle';
import { useNodeStatuses, useThresholds } from '@/features/dashboard/hooks';
import { sectionName } from '@/features/dashboard/labels';
import { useNow } from '@/hooks/useNow';
import { useT } from '@/i18n';
import { formatDateTime, formatLimit, formatSafeRange, formatValue } from '@/lib/format';
import { DEFAULT_THRESHOLDS } from '@/shared/risk';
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
  const nodes = useNodeStatuses();
  const now = useNow(30_000);
  const ack = useAcknowledge();
  const ble = useBle();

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
  const bands = thresholds.data ?? [];
  const advice = adviceForEvent(
    { alertType: a.alert_type, parameter: a.parameter, level: a.risk_level, direction: null, value: a.observed_value },
    bands,
  );
  const action =
    advice.actionKey && (a.alert_type !== 'health' || a.observed_value !== null) ? t(advice.actionKey) : null;
  const p = a.parameter;
  // Has it returned to normal? The node's latest fresh reading for this parameter.
  const key = eventKey(a.device_id, a.alert_type, p);
  let live: LiveObservation | undefined;
  if (p && isDirectDevice(a.device_id)) {
    // A sensor connected directly over Bluetooth: its latest live sample.
    const connected =
      ble.state === 'connected' &&
      ble.pairing?.deviceId === null &&
      `direct:${ble.pairing.peripheralId}` === a.device_id &&
      ble.lastSample &&
      ble.lastSampleAt !== null;
    live = connected
      ? observeSample(
          {},
          ble.lastSample!,
          new Date(ble.lastSampleAt!).toISOString(),
          bands.length ? bands : DEFAULT_THRESHOLDS,
          {
            deviceId: a.device_id,
            label: null,
            confirm: 1,
          },
        ).observations.find((o) => o.parameter === p)
      : undefined;
  } else if (p && nodes.data) {
    live = observeNodes(nodes.data, bands, now).find((o) => o.key === key);
  }
  const nowText = !live
    ? t('alertPopup.nowUnknown')
    : live.level === 'low'
      ? t('alertPopup.nowNormal', { value: formatValue(live.parameter, live.value, live.belowDetection) })
      : t('alertPopup.nowLevel', {
          level: t(`risk.level.${live.level}`),
          value: formatValue(live.parameter, live.value, live.belowDetection),
        });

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
        {a.node_location ? <InfoRow label={t('alerts.section')} value={sectionName(a.node_location)} /> : null}
        <InfoRow label={t('alerts.house')} value={a.house_name ?? t('common.dash')} />
        <InfoRow label={t('alerts.time')} value={formatDateTime(a.created_at)} />
        {p && a.observed_value !== null ? (
          <InfoRow label={t('alerts.measured')} value={formatValue(p, a.observed_value)} />
        ) : null}
        {p && advice.limit ? (
          <InfoRow
            label={t('alertPopup.limit')}
            value={t(advice.limit.side === 'above' ? 'alertPopup.limitAbove' : 'alertPopup.limitBelow', {
              value: formatLimit(p, advice.limit.value),
              level: t(`risk.level.${a.risk_level}`),
            })}
          />
        ) : null}
        {p && bands.length ? <InfoRow label={t('alertPopup.safeRange')} value={formatSafeRange(p, bands)} /> : null}
        {p ? <InfoRow label={t('alertPopup.now')} value={nowText} /> : null}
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
