import { useQueries } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  Button,
  Card,
  EmptyState,
  Icon,
  NodeSelector,
  PARAM_ICON,
  SegmentedControl,
  SheetLayout,
  Skeleton,
  Text,
  TrendChart,
} from '@/components';
import { api, type TrendPeriod, type TrendPoint } from '@/data';
import { qk } from '@/data/query-keys';
import { NOTIFICATIONS_SHEET_HEIGHT, NotificationsSheet } from '@/features/alerts/NotificationsSheet';
import { useHouseView } from '@/features/dashboard/hooks';
import { countGapPeriods, summarizeTrend } from '@/features/history/model';
import { MenuButton, ReturnButton } from '@/features/navigation/SideMenu';
import { useNow } from '@/hooks/useNow';
import { useT } from '@/i18n';
import { formatValue } from '@/lib/format';
import { bandsFor, PARAMETERS, type Parameter, type ThresholdBand } from '@/shared/risk';
import { makeStyles, useTheme } from '@/theme';

const PERIODS: TrendPeriod[] = ['day', 'week', 'month', 'year'];

/**
 * Figma "Analytics": Recent / Week / Month / Year, an averages strip (tap a
 * column to show or hide its chart), and one trend card per measurement
 * with the safe range drawn as dotted lines.
 */
export default function AnalyticsScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const now = useNow(60_000);
  const view = useHouseView(now);
  const [period, setPeriod] = useState<TrendPeriod>('day');
  const [hidden, setHidden] = useState<Set<Parameter>>(new Set());

  const deviceIds = view.selected ? [view.selected.node.device_id] : view.views.map((v) => v.node.device_id);
  const trends = useQueries({
    queries: PARAMETERS.map((p) => ({
      queryKey: qk.trends(deviceIds, p, period),
      queryFn: () => api.getTrends(deviceIds, p, period),
      enabled: deviceIds.length > 0,
      placeholderData: (prev: TrendPoint[] | undefined) => prev,
    })),
  });
  const byParam = Object.fromEntries(PARAMETERS.map((p, i) => [p, trends[i]])) as Record<
    Parameter,
    (typeof trends)[number]
  >;

  const toggle = (p: Parameter) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });

  return (
    <SheetLayout
      left={<MenuButton />}
      right={<ReturnButton />}
      footer={<NotificationsSheet />}
      footerSpace={NOTIFICATIONS_SHEET_HEIGHT}
      onRefresh={() => void Promise.all(trends.map((q) => q.refetch()))}
      refreshing={trends.some((q) => q.isRefetching)}
    >
      <SegmentedControl
        accessibilityLabel={t('history.title')}
        options={PERIODS.map((p) => ({ value: p, label: t(`analytics.period.${p}`) }))}
        value={period}
        onChange={setPeriod}
      />
      <View style={styles.rule} />

      {!view.isLoading && !view.house ? (
        <EmptyState icon="barn" title={t('dashboard.noHouses')} message={t('dashboard.noHousesHint')} />
      ) : (
        <>
          {view.views.length > 1 ? (
            <NodeSelector
              label={t('dashboard.sections')}
              options={[
                { id: 'all', label: t('dashboard.allSections'), level: view.summary.level },
                ...view.views.map((v) => ({
                  id: v.node.device_id,
                  label: t(`location.${v.node.node_location}`),
                  level: v.classification.overall,
                })),
              ]}
              selected={view.nodeId}
              onSelect={view.selectNode}
            />
          ) : null}

          <View style={styles.averages}>
            {PARAMETERS.map((p, i) => {
              const avg = summarizeTrend(byParam[p].data ?? []).avg;
              const shown = !hidden.has(p);
              return (
                <Pressable
                  key={p}
                  onPress={() => toggle(p)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: shown }}
                  accessibilityLabel={`${t(`analytics.avg.${p}`)} ${formatValue(p, avg)}`}
                  accessibilityHint={t('analytics.jumpTo', { param: t(`param.${p}`) })}
                  style={[styles.avgCol, i > 0 && styles.avgDivider]}
                >
                  <Icon name={PARAM_ICON[p]} size={36} color={colors.text} />
                  <Text variant="caption" align="center" style={styles.avgText}>
                    {t(`analytics.avg.${p}`)}
                    {'\n'}
                    {formatValue(p, avg)}
                  </Text>
                  <Icon name={shown ? 'chevron-down' : 'chevron-up'} size={28} color={colors.text} />
                </Pressable>
              );
            })}
          </View>

          {PARAMETERS.filter((p) => !hidden.has(p)).map((p) => (
            <TrendCard key={p} parameter={p} period={period} query={byParam[p]} bands={bandsFor(p, view.thresholds)} />
          ))}

          <Button
            label={t('history.eventLog')}
            variant="outline"
            icon="format-list-bulleted"
            onPress={() => router.push('/events')}
          />
        </>
      )}
    </SheetLayout>
  );
}

interface TrendCardProps {
  parameter: Parameter;
  period: TrendPeriod;
  bands: ThresholdBand[];
  query: { data?: TrendPoint[]; isPending: boolean; error: Error | null; refetch: () => unknown };
}

function TrendCard({ parameter, period, bands, query }: TrendCardProps) {
  const t = useT();
  const styles = useStyles();
  const points = query.data ?? [];
  const summary = summarizeTrend(points);
  const gaps = countGapPeriods(points);
  const fmt = (v: number | null) => formatValue(parameter, v);
  const paramName = t(`param.${parameter}`);

  return (
    <Card style={styles.chartCard} padded={false}>
      <Text variant="bodyStrong" style={styles.chartTitle} accessibilityRole="header">
        {t(`analytics.trend.${parameter}`)}
      </Text>
      {query.isPending ? (
        <Skeleton height={200} />
      ) : query.error ? (
        <EmptyState
          tone="error"
          icon="cloud-off-outline"
          title={t('common.errorTitle')}
          message={query.error.message}
          actionLabel={t('common.retry')}
          onAction={() => void query.refetch()}
        />
      ) : summary.avg === null ? (
        <EmptyState icon="chart-line" title={t('history.noData')} />
      ) : (
        <TrendChart
          points={points}
          parameter={parameter}
          bands={bands}
          period={period}
          accessibilityLabel={t('history.chartA11y', {
            param: paramName,
            period: t(`history.periodLong.${period}`),
            avg: fmt(summary.avg),
            min: fmt(summary.min),
            max: fmt(summary.max),
          })}
        />
      )}
      <View style={styles.stats}>
        <Stat label={t('history.lowest')} value={fmt(summary.min)} />
        <Stat label={t('history.average')} value={fmt(summary.avg)} />
        <Stat label={t('history.highest')} value={fmt(summary.max)} />
      </View>
      {gaps > 0 ? (
        <Text variant="caption" color="textMuted" style={styles.gap}>
          {t('history.gapCount', { count: gaps })} — {t('history.gapNote')}
        </Text>
      ) : null}
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text variant="caption" color="textMuted">
        {label}
      </Text>
      <Text variant="bodyStrong">{value}</Text>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    rule: { height: 1, backgroundColor: t.colors.text, marginHorizontal: -t.spacing.xs },
    averages: {
      flexDirection: 'row',
      backgroundColor: t.colors.surface,
      borderRadius: t.radius.lg,
      paddingVertical: t.spacing.md,
    },
    avgCol: { flex: 1, alignItems: 'center', gap: 2, minHeight: t.touchTarget },
    avgDivider: { borderLeftWidth: 1, borderLeftColor: t.colors.text },
    avgText: { fontFamily: t.typography.heading.fontFamily, fontSize: 13, lineHeight: 17 },
    chartCard: { backgroundColor: t.colors.paper, padding: t.spacing.md, gap: t.spacing.sm },
    chartTitle: { fontSize: 18, lineHeight: 24, color: t.colors.textMuted },
    stats: { flexDirection: 'row', justifyContent: 'space-around' },
    stat: { alignItems: 'center' },
    gap: { textAlign: 'center' },
  }),
);
