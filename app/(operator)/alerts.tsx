import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, RefreshControl, StyleSheet, View } from 'react-native';

import { Button, EmptyState, ListSkeleton, SegmentedControl, Text } from '@/components';
import { ApiError } from '@/data';
import { AlertRow } from '@/features/alerts/AlertRow';
import { useAcknowledge, useAlertPages, useLocalAlerts } from '@/features/alerts/hooks';
import { mergeAlerts } from '@/features/alerts/local-alerts';
import { groupByDay, matchesFilter, type AlertFilter, type AlertListItem } from '@/features/alerts/model';
import { useNow } from '@/hooks/useNow';
import { useT } from '@/i18n';
import { makeStyles, useTheme } from '@/theme';

const FILTERS: AlertFilter[] = ['all', 'health', 'device', 'actuator'];

export default function AlertsScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const now = useNow(60_000);
  const [filter, setFilter] = useState<AlertFilter>('all');
  const pages = useAlertPages();
  const local = useLocalAlerts();
  const ack = useAcknowledge();

  const items = useMemo(() => {
    const all = mergeAlerts(pages.data?.pages.flat() ?? [], local);
    return groupByDay(
      all.filter((a) => matchesFilter(a, filter)),
      now,
    );
  }, [pages.data, local, filter, now]);

  const stickyHeaderIndices = useMemo(() => items.flatMap((it, i) => (it.kind === 'header' ? [i] : [])), [items]);

  const acknowledge = (id: number) =>
    ack.mutate(id, {
      onError: (e) => Alert.alert(t('common.errorTitle'), e instanceof ApiError ? e.message : String(e)),
    });

  const header = (
    <View style={styles.filters}>
      <SegmentedControl
        accessibilityLabel={t('alerts.title')}
        options={FILTERS.map((f) => ({ value: f, label: t(`alerts.filter.${f}`) }))}
        value={filter}
        onChange={setFilter}
      />
    </View>
  );

  if (pages.isPending && local.length === 0) {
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
      <FlashList<AlertListItem>
        data={items}
        keyExtractor={(it) => it.key}
        getItemType={(it) => it.kind}
        stickyHeaderIndices={stickyHeaderIndices}
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={pages.isRefetching && !pages.isFetchingNextPage}
            onRefresh={() => void pages.refetch()}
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
            <AlertRow
              alert={item.alert}
              onPress={() => router.push({ pathname: '/alert/[id]', params: { id: String(item.alert.id) } })}
              onAcknowledge={() => acknowledge(item.alert.id)}
            />
          )
        }
        ListEmptyComponent={
          pages.error ? (
            <EmptyState
              tone="error"
              icon="cloud-off-outline"
              title={t('common.errorTitle')}
              message={pages.error.message}
              actionLabel={t('common.retry')}
              onAction={() => pages.refetch()}
            />
          ) : (
            <EmptyState icon="bell-check-outline" title={t('alerts.empty')} message={t('alerts.emptyHint')} />
          )
        }
        ListFooterComponent={
          pages.hasNextPage ? (
            <View style={styles.pad}>
              <Button
                label={t('alerts.loadMore')}
                variant="ghost"
                loading={pages.isFetchingNextPage}
                onPress={() => void pages.fetchNextPage()}
              />
            </View>
          ) : (
            <View style={styles.footerSpace} />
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
    filters: { padding: t.spacing.lg, paddingBottom: t.spacing.sm },
    dayHeader: { backgroundColor: t.colors.background, paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.sm },
    footerSpace: { height: t.spacing.xxl },
  }),
);
