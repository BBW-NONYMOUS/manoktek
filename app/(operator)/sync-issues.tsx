import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Card, EmptyState, ListSkeleton, Screen, Text } from '@/components';
import { useAllDevices } from '@/features/admin/hooks';
import { useT } from '@/i18n';
import { formatDateTime } from '@/lib/format';
import { syncEngine, useSyncStatus, type OutboxRow } from '@/offline';
import { differences } from '@/offline/ops';
import type { OpPayloads } from '@/offline/outbox';
import { makeStyles } from '@/theme';

/**
 * Changes made offline that the server refused, or that clash with someone
 * else's change. Conflicts: keep theirs or use mine. Refused: dismiss.
 */
export default function SyncIssuesScreen() {
  const t = useT();
  const styles = useStyles();
  const count = useSyncStatus((s) => s.issues);
  const issues = useQuery({ queryKey: ['sync', 'issues', count], queryFn: () => syncEngine.issues() });
  const devices = useAllDevices();
  const [busy, setBusy] = useState<string | null>(null);

  const deviceName = (id: string) => devices.data?.find((d) => d.id === id)?.device_name ?? id.slice(0, 8);

  const title = (row: OutboxRow) => {
    switch (row.kind) {
      case 'save_house':
        return t('sync.kind.save_house', { name: (row.payload as OpPayloads['save_house']).fields.name });
      case 'save_device': {
        const p = row.payload as OpPayloads['save_device'];
        return t('sync.kind.save_device', { name: (p.fields.device_name as string) ?? deviceName(p.id) });
      }
      case 'save_calibration':
        return t('sync.kind.save_calibration', {
          name: deviceName((row.payload as OpPayloads['save_calibration']).deviceId),
        });
      case 'save_thresholds':
        return t('sync.kind.save_thresholds', {
          name: t(`param.${(row.payload as OpPayloads['save_thresholds']).parameter}`),
        });
      case 'send_command': {
        const p = row.payload as OpPayloads['send_command'];
        return t('sync.kind.send_command', { name: t(`controls.${p.actuator}`), state: t(`controls.${p.action}`) });
      }
      case 'ble_samples':
      case 'ble_readings':
        return t('sync.kind.ble_readings', { name: deviceName((row.payload as OpPayloads['ble_readings']).deviceId) });
      default:
        return t(`sync.kind.${row.kind}`);
    }
  };

  const act = async (clientId: string, fn: () => Promise<void>) => {
    setBusy(clientId);
    try {
      await fn();
      await issues.refetch();
    } finally {
      setBusy(null);
    }
  };

  if (issues.isPending) {
    return (
      <Screen>
        <ListSkeleton rows={3} />
      </Screen>
    );
  }

  if (!issues.data?.length) {
    return (
      <Screen>
        <EmptyState icon="cloud-check-outline" title={t('sync.empty')} />
      </Screen>
    );
  }

  return (
    <Screen>
      {issues.data.map((row) => (
        <Card key={row.client_id} style={styles.card}>
          <Text variant="subheading">{title(row)}</Text>
          <Text variant="caption" color="textMuted">
            {t('sync.madeAt', { time: formatDateTime(row.queued_at) })}
          </Text>

          {row.status === 'conflict' ? (
            <>
              <Text variant="bodyStrong">{t('sync.conflictTitle')}</Text>
              <Text>{t('sync.conflictBody')}</Text>
              <View style={styles.table}>
                <View style={styles.tr}>
                  <Text variant="label" color="textMuted" style={styles.td}>
                    {t('sync.field')}
                  </Text>
                  <Text variant="label" color="textMuted" style={styles.td}>
                    {t('sync.yours')}
                  </Text>
                  <Text variant="label" color="textMuted" style={styles.td}>
                    {t('sync.theirs')}
                  </Text>
                </View>
                {differences(row).map((d) => (
                  <View key={d.field} style={styles.tr}>
                    <Text variant="caption" style={styles.td}>
                      {d.field}
                    </Text>
                    <Text variant="caption" style={styles.td}>
                      {show(d.mine)}
                    </Text>
                    <Text variant="caption" style={styles.td}>
                      {show(d.theirs)}
                    </Text>
                  </View>
                ))}
              </View>
              <View style={styles.actions}>
                <Button
                  label={t('sync.keepTheirs')}
                  variant="outline"
                  compact
                  loading={busy === row.client_id}
                  onPress={() => void act(row.client_id, () => syncEngine.discard(row.client_id))}
                />
                <Button
                  label={t('sync.useMine')}
                  compact
                  loading={busy === row.client_id}
                  onPress={() => void act(row.client_id, () => syncEngine.overwrite(row.client_id))}
                />
              </View>
            </>
          ) : (
            <>
              <Text variant="bodyStrong">{t('sync.failedTitle')}</Text>
              <Text>{row.error_code === 'expired' ? t('sync.commandExpired') : row.error}</Text>
              <View style={styles.actions}>
                <Button
                  label={t('sync.dismiss')}
                  variant="tonal"
                  compact
                  loading={busy === row.client_id}
                  onPress={() => void act(row.client_id, () => syncEngine.discard(row.client_id))}
                />
              </View>
            </>
          )}
        </Card>
      ))}
    </Screen>
  );
}

const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    card: { gap: t.spacing.sm },
    table: { gap: t.spacing.xs },
    tr: { flexDirection: 'row', gap: t.spacing.sm },
    td: { flex: 1 },
    actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: t.spacing.sm, marginTop: t.spacing.xs },
  }),
);
