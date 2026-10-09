import { FlashList } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { ChoiceChips, EmptyState, ListSkeleton, SegmentedControl, Text } from '@/components';
import { api, type Device, type EventLogItem, type TransmissionRecord } from '@/data';
import { qk } from '@/data/query-keys';
import { useAllDevices } from '@/features/admin/hooks';
import { EventRow } from '@/features/events/EventRow';
import { RANGE_MS, type EventRange } from '@/features/events/grouping';
import { useNow } from '@/hooks/useNow';
import { useT } from '@/i18n';
import { formatDateTime, formatValue } from '@/lib/format';
import { makeStyles, useTheme } from '@/theme';

type Tab = 'transmissions' | 'events' | 'alerts' | 'actuators';

type Row = { kind: 'tx'; key: string; tx: TransmissionRecord } | { kind: 'event'; key: string; item: EventLogItem };

/** Transmission history, sensor faults, sync records, all alerts and all actuator actions. */
export default function SystemHistoryScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const now = useNow(60_000);
  const devices = useAllDevices();
  const [tab, setTab] = useState<Tab>('transmissions');
  const [range, setRange] = useState<EventRange>('day');
  const [deviceId, setDeviceId] = useState<string>('all');

  const deviceIds = deviceId === 'all' ? (devices.data ?? []).map((d) => d.id) : [deviceId];
  const since = new Date(Math.floor((now - RANGE_MS[range]) / 60_000) * 60_000).toISOString();
  const filter = { deviceIds, since };
  const key = `${deviceIds.join(',')}|${range}`;

  const data = useQuery({
    queryKey: qk.admin.history(tab, key),
    enabled: deviceIds.length > 0,
    queryFn: async (): Promise<Row[]> => {
      switch (tab) {
        case 'transmissions':
          return (await api.getTransmissions(filter)).map((tx) => ({
            kind: 'tx',
            key: `${tx.device_id}${tx.recorded_at}`,
            tx,
          }));
        case 'events':
          return (await api.getDeviceEvents(filter)).map((e) => ({
            kind: 'event',
            key: `e${e.id}`,
            item: { kind: 'device', id: `e${e.id}`, at: e.started_at, deviceId: e.device_id, event: e },
          }));
        case 'alerts':
          return (await api.getAllAlerts(filter)).map((a) => ({
            kind: 'event',
            key: `a${a.id}`,
            item: { kind: 'alert', id: `a${a.id}`, at: a.created_at, deviceId: a.device_id, alert: a },
          }));
        default:
          return (await api.getActuatorLogs(filter)).map((l) => ({
            kind: 'event',
            key: `l${l.id}`,
            item: { kind: 'actuator', id: `l${l.id}`, at: l.executed_at, deviceId: l.device_id, log: l },
          }));
      }
    },
  });

  const names = useMemo(
    () =>
      new Map(
        (devices.data ?? []).map((d: Device) => [d.id, `${d.device_name} · ${t(`location.${d.node_location}`)}`]),
      ),
    [devices.data, t],
  );

  const header = (
    <View style={styles.filters}>
      <SegmentedControl<Tab>
        accessibilityLabel="Record type"
        options={[
          { value: 'transmissions', label: 'Readings' },
          { value: 'events', label: 'Faults & sync' },
          { value: 'alerts', label: 'Alerts' },
          { value: 'actuators', label: 'Actuators' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <SegmentedControl<EventRange>
        accessibilityLabel="Date range"
        options={(['day', 'week', 'month'] as const).map((r) => ({ value: r, label: t(`events.range.${r}`) }))}
        value={range}
        onChange={setRange}
      />
      <ChoiceChips
        label="Device"
        options={[
          { value: 'all', label: 'All devices' },
          ...(devices.data ?? []).map((d) => ({ value: d.id, label: d.device_name })),
        ]}
        value={deviceId}
        onChange={setDeviceId}
      />
      {tab === 'transmissions' ? (
        <Text variant="caption" color="textMuted">
          Shows every 5-minute record including Incomplete (fewer than 24/30 valid samples) and Invalid ones, which are
          excluded from risk and trends. Latest 500.
        </Text>
      ) : null}
    </View>
  );

  return (
    <View style={styles.fill}>
      <FlashList<Row>
        data={data.data ?? []}
        keyExtractor={(r) => r.key}
        getItemType={(r) => r.kind}
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={data.isRefetching}
            onRefresh={() => void data.refetch()}
            colors={[colors.primary]}
          />
        }
        renderItem={({ item }) =>
          item.kind === 'tx' ? (
            <TxRow tx={item.tx} name={names.get(item.tx.device_id)} />
          ) : (
            <EventRow item={item.item} where={names.get(item.item.deviceId)} />
          )
        }
        ListEmptyComponent={
          data.isPending ? (
            <View style={styles.pad}>
              <ListSkeleton />
            </View>
          ) : data.error ? (
            <EmptyState
              tone="error"
              title={t('common.errorTitle')}
              message={data.error.message}
              actionLabel={t('common.retry')}
              onAction={() => data.refetch()}
            />
          ) : (
            <EmptyState icon="database-off-outline" title="No records in this period" />
          )
        }
      />
    </View>
  );
}

function TxRow({ tx, name }: { tx: TransmissionRecord; name?: string }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const status = (sensor: string, s: TransmissionRecord['dht_status']) => {
    const c = s === 'valid' ? colors.status.online : s === 'incomplete' ? colors.risk.moderate : colors.status.fault;
    return (
      <View style={[styles.pill, { backgroundColor: c.bg }]}>
        <Text variant="label" color={c.fg}>
          {sensor} {s}
        </Text>
      </View>
    );
  };
  const delayS = Math.round((Date.parse(tx.received_at) - Date.parse(tx.recorded_at)) / 1000);
  return (
    <View style={styles.tx} accessible>
      <View style={styles.txTop}>
        <Text variant="bodyStrong" style={styles.flex}>
          {formatDateTime(tx.recorded_at)}
        </Text>
        {status('DHT22', tx.dht_status)}
        {status('MQ-137', tx.ammonia_status)}
      </View>
      <Text>
        {formatValue('temperature', tx.temperature)} · {formatValue('humidity', tx.humidity)} ·{' '}
        {formatValue('ammonia', tx.ammonia_ppm, tx.below_detection)}
      </Text>
      <Text variant="caption" color="textMuted">
        {name} · received {delayS > 120 ? `${Math.round(delayS / 60)} min late (offline queue)` : `after ${delayS}s`}
      </Text>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: t.colors.background },
    pad: { padding: t.spacing.lg },
    filters: { padding: t.spacing.lg, gap: t.spacing.md },
    flex: { flex: 1 },
    tx: {
      paddingHorizontal: t.spacing.lg,
      paddingVertical: t.spacing.md,
      gap: 2,
      backgroundColor: t.colors.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.colors.border,
    },
    txTop: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs },
    pill: { paddingHorizontal: t.spacing.sm, paddingVertical: 1, borderRadius: t.radius.pill },
  }),
);
