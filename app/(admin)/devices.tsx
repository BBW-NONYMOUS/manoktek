import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Button, Card, EmptyState, ListRow, ListSkeleton, Screen, StatusChip, Text } from '@/components';
import { useAllDevices, useProfiles } from '@/features/admin/hooks';
import { useHouses } from '@/features/dashboard/hooks';
import { useNow } from '@/hooks/useNow';
import { useT } from '@/i18n';
import { formatDateTime, timeAgo } from '@/lib/format';
import { makeStyles } from '@/theme';

const CLASS_LABEL = {
  backyard: 'Backyard (1–500)',
  small: 'Small-scale (501–5,000)',
  medium: 'Medium-scale (5,001–20,000)',
} as const;

/** Poultry houses and their ESP32 nodes: status, last seen, location and operator. */
export default function DevicesScreen() {
  const t = useT();
  const styles = useStyles();
  const now = useNow();
  const houses = useHouses();
  const devices = useAllDevices();
  const profiles = useProfiles();

  const refetch = () => void Promise.all([houses.refetch(), devices.refetch(), profiles.refetch()]);
  const operatorName = (id: string | null) => {
    const p = profiles.data?.find((x) => x.id === id);
    return p ? (p.full_name ?? p.username) : 'Unassigned';
  };

  if (houses.isPending || devices.isPending) {
    return (
      <Screen>
        <ListSkeleton />
      </Screen>
    );
  }
  const error = houses.error ?? devices.error;
  if (error) {
    return (
      <Screen>
        <EmptyState
          tone="error"
          title={t('common.errorTitle')}
          message={error.message}
          actionLabel={t('common.retry')}
          onAction={refetch}
        />
      </Screen>
    );
  }

  return (
    <Screen onRefresh={refetch} refreshing={devices.isRefetching}>
      <Button label="Register poultry house" icon="barn" onPress={() => router.push('/house-form')} />

      {(houses.data ?? []).length === 0 ? <EmptyState icon="barn" title="No poultry houses yet" /> : null}

      {(houses.data ?? []).map((h) => {
        const nodes = (devices.data ?? []).filter((d) => d.house_id === h.id);
        return (
          <Card key={h.id} padded={false} style={styles.house}>
            <View style={styles.houseHeader}>
              <View style={styles.flex}>
                <Text variant="heading">{h.name}</Text>
                <Text variant="caption" color="textMuted">
                  {CLASS_LABEL[h.classification]} · {h.length_m} × {h.width_m} m = {h.floor_area_m2} m² ·{' '}
                  {h.chick_count.toLocaleString()} chicks
                </Text>
              </View>
              <Button
                label={t('common.edit')}
                variant="ghost"
                compact
                icon="pencil-outline"
                onPress={() => router.push({ pathname: '/house-form', params: { id: h.id } })}
              />
            </View>
            {nodes.map((d) => (
              <ListRow
                key={d.id}
                icon="access-point"
                title={`${t(`location.${d.node_location}`)} · ${d.device_name}`}
                subtitle={`${operatorName(d.assigned_user_id)} · Last seen ${d.last_seen ? `${timeAgo(d.last_seen, now)} (${formatDateTime(d.last_seen)})` : 'never'}${d.firmware_version ? ` · fw ${d.firmware_version}` : ''}`}
                right={<StatusChip status={d.status} />}
                onPress={() => router.push({ pathname: '/device-form', params: { id: d.id } })}
              />
            ))}
            <View style={styles.addRow}>
              <Button
                label="Add sensor node"
                variant="secondary"
                icon="plus"
                compact
                onPress={() => router.push({ pathname: '/device-form', params: { houseId: h.id } })}
              />
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    flex: { flex: 1, gap: 2 },
    house: { overflow: 'hidden' },
    houseHeader: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, padding: t.spacing.lg },
    addRow: { padding: t.spacing.md, alignItems: 'flex-start' },
  }),
);
