import { FlashList } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { EmptyState, ListSkeleton, SegmentedControl, Text } from '@/components';
import { api } from '@/data';
import { qk } from '@/data/query-keys';
import { useHouseView } from '@/features/dashboard/hooks';
import { sectionName } from '@/features/dashboard/labels';
import { EventRow } from '@/features/events/EventRow';
import { groupEventsByDay, RANGE_MS, type EventListItem, type EventRange } from '@/features/events/grouping';
import { useNow } from '@/hooks/useNow';
import { useT } from '@/i18n';
import { makeStyles, useTheme } from '@/theme';

/** Confirmed hazards, actuator actions (auto/manual), disconnections and data gaps. */
export default function EventLogScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const now = useNow(60_000);
  const view = useHouseView(now);
  const [range, setRange] = useState<EventRange>('week');

  const deviceIds = view.views.map((v) => v.node.device_id);
  // Round "since" to the minute so the query key is stable between renders.
  const since = new Date(Math.floor((now - RANGE_MS[range]) / 60_000) * 60_000).toISOString();
  const events = useQuery({
    queryKey: qk.events(`${deviceIds.join(',')}|${range}`),
    queryFn: () => api.getEventLog({ deviceIds, since }),
    enabled: deviceIds.length > 0,
  });

  const items = useMemo(() => groupEventsByDay(events.data ?? [], now), [events.data, now]);
  const where = useMemo(() => {
    const m = new Map<string, string>();
    view.views.forEach((v) =>
      m.set(v.node.device_id, view.views.length > 1 ? sectionName(v.node.node_location) : v.node.device_name),
    );
    return m;
  }, [view.views]);

  const header = (
    <View style={styles.filters}>
      <SegmentedControl
        accessibilityLabel={t('events.title')}
        options={(['day', 'week', 'month'] as const).map((r) => ({ value: r, label: t(`events.range.${r}`) }))}
        value={range}
        onChange={setRange}
      />
      {view.house ? (
        <Text variant="caption" color="textMuted">
          {view.house.name}
        </Text>
      ) : null}
    </View>
  );

  if (events.isPending && deviceIds.length > 0) {
    return (
      <View style={styles.fill}>
        {header}
        <View style={styles.pad}>
          <ListSkeleton />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <FlashList<EventListItem>
        data={items}
        keyExtractor={(it) => it.key}
        getItemType={(it) => it.kind}
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={events.isRefetching}
            onRefresh={() => void events.refetch()}
            colors={[colors.primary]}
          />
        }
        renderItem={({ item }) =>
          item.kind === 'header' ? (
            <View style={styles.dayHeader} accessibilityRole="header">
              <Text variant="label" color="textMuted">
                {item.label}
              </Text>
            </View>
          ) : (
            <EventRow item={item.item} where={where.get(item.item.deviceId)} />
          )
        }
        ListEmptyComponent={
          events.error ? (
            <EmptyState
              tone="error"
              icon="cloud-off-outline"
              title={t('common.errorTitle')}
              message={events.error.message}
              actionLabel={t('common.retry')}
              onAction={() => events.refetch()}
            />
          ) : (
            <EmptyState icon="calendar-blank-outline" title={t('events.empty')} />
          )
        }
      />
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: t.colors.background },
    pad: { padding: t.spacing.lg },
    filters: { padding: t.spacing.lg, gap: t.spacing.sm },
    dayHeader: { paddingHorizontal: t.spacing.lg, paddingTop: t.spacing.lg, paddingBottom: t.spacing.sm },
  }),
);
