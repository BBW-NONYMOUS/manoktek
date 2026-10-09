import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Avatar,
  Banner,
  Button,
  Card,
  DashboardSkeleton,
  EmptyState,
  Icon,
  NodeSelector,
  ParameterCard,
  PARAM_ICON,
  RISK_ICON,
  SheetLayout,
  StatusChip,
  Text,
} from '@/components';
import { NOTIFICATIONS_SHEET_HEIGHT, NotificationsSheet } from '@/features/alerts/NotificationsSheet';
import { useAuth } from '@/features/auth/AuthProvider';
import { useHouseView } from '@/features/dashboard/hooks';
import { sectionName, worstHealth } from '@/features/dashboard/labels';
import { bannerDriver, EMPTY_CLASSIFICATION, worstPerParameter, type NodeView } from '@/features/dashboard/model';
import { MenuButton } from '@/features/navigation/SideMenu';
import { SyncBanner } from '@/features/sync/SyncBanner';
import { useNow } from '@/hooks/useNow';
import { useT } from '@/i18n';
import { avatarUrl } from '@/lib/avatar';
import { formatSafeRange, formatTime, formatValue, timeAgo } from '@/lib/format';
import { adviceFor, issueKey, type Parameter, type ParameterRisk, type RiskLevel } from '@/shared/risk';
import { useConnection } from '@/store/connection';
import { elevation, makeStyles, useTheme } from '@/theme';

/**
 * Figma "Dashboard": avatar circle on the orange band, Temperature and
 * Humidity reading cards, the overall-risk card with the ammonia level, and
 * the Recent Notifications sheet docked at the bottom.
 */
export default function HomeScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const now = useNow();
  const { profile } = useAuth();
  const online = useConnection((s) => s.online);
  const realtime = useConnection((s) => s.realtime);
  const view = useHouseView(now);

  const frame = (children: ReactNode) => (
    <SheetLayout
      emblem={
        <Avatar name={profile?.full_name || profile?.username} photo={avatarUrl(profile?.avatar_path)} size={192} />
      }
      left={<MenuButton />}
      footer={<NotificationsSheet />}
      footerSpace={NOTIFICATIONS_SHEET_HEIGHT}
      onRefresh={view.refetch}
      refreshing={view.isRefetching}
    >
      {children}
    </SheetLayout>
  );

  if (view.isLoading && !view.house) return frame(<DashboardSkeleton />);

  if (!view.house) {
    return frame(
      view.error ? (
        <EmptyState
          tone="error"
          icon="cloud-off-outline"
          title={t('common.errorTitle')}
          message={view.error.message}
          actionLabel={t('common.retry')}
          onAction={view.refetch}
        />
      ) : (
        <EmptyState icon="barn" title={t('dashboard.noHouses')} message={t('dashboard.noHousesHint')} />
      ),
    );
  }

  const { house, views, summary, selected } = view;
  const focus: NodeView[] = selected ? [selected] : views;
  const multiNode = views.length > 1;

  const level = selected ? selected.classification.overall : summary.level;
  const driver = bannerDriver(selected, summary);
  let headline = t('dashboard.noReading');
  if (level === 'low') headline = t('issue.allGood');
  else if (driver) {
    const issue = t(issueKey(driver.risk.parameter, driver.risk.direction ?? 'high'));
    headline = multiNode
      ? t('dashboard.affected', { issue, section: sectionName(driver.view.node.node_location) })
      : issue;
  }
  const latest =
    focus
      .map((v) => v.readingAt)
      .filter((x): x is string => !!x)
      .sort()
      .pop() ?? null;
  const advice = adviceFor((selected ?? summary.worst?.view ?? views[0])?.classification ?? EMPTY_CLASSIFICATION);
  const offlineNodes = focus.filter((v) => v.health === 'offline');

  const reading = (p: Parameter) => {
    const pick = selected ? { risk: selected.classification[p], view: selected } : worstPerParameter(views, p);
    const risk: ParameterRisk = pick?.risk ?? { parameter: p, value: null, level: null, direction: null };
    const source = pick?.view;
    const updated = timeAgo(source?.readingAt, now);
    return {
      risk,
      source,
      updatedText:
        !selected && multiNode && source
          ? `${sectionName(source.node.node_location)} · ${updated}`
          : t('common.updated', { time: updated }),
    };
  };
  const ammonia = reading('ammonia');

  return frame(
    <>
      <SyncBanner fallbackTime={view.dataUpdatedAt} />
      {online && !realtime ? <Banner tone="info" icon="sync" message={t('offline.realtime')} /> : null}

      {view.houses.length > 1 ? (
        <NodeSelector
          label={t('dashboard.chooseHouse')}
          options={view.houses.map((h) => ({ id: h.id, label: h.name, level: view.houseLevels.get(h.id) ?? null }))}
          selected={house.id}
          onSelect={view.selectHouse}
        />
      ) : null}

      <View style={styles.houseRow}>
        <View style={styles.flex}>
          <Text variant="bodyStrong" accessibilityRole="header" numberOfLines={1}>
            {house.name}
          </Text>
          <Text variant="caption" color="textMuted">
            {t('dashboard.houseSummary', { area: house.floor_area_m2, chicks: house.chick_count.toLocaleString() })}
          </Text>
        </View>
        <StatusChip status={selected ? selected.health : worstHealth(views)} />
      </View>

      {multiNode ? (
        <NodeSelector
          label={t('dashboard.sections')}
          options={[
            { id: 'all', label: t('dashboard.allSections'), level: summary.level },
            ...views.map((v) => ({
              id: v.node.device_id,
              label: t(`location.${v.node.node_location}`),
              level: v.classification.overall,
              offline: v.health === 'offline',
            })),
          ]}
          selected={view.nodeId}
          onSelect={view.selectNode}
        />
      ) : null}

      {(['temperature', 'humidity'] as const).map((p) => {
        const r = reading(p);
        return (
          <ParameterCard
            key={p}
            parameter={p}
            value={r.risk.value}
            level={r.risk.level}
            direction={r.risk.direction}
            safeRange={formatSafeRange(p, view.thresholds)}
            updatedText={r.updatedText}
            stale={r.source?.stale}
          />
        );
      })}

      <RiskSummaryCard
        level={level}
        ammonia={formatValue('ammonia', ammonia.risk.value, !!ammonia.source?.node.ammonia_below_detection)}
        ammoniaLevel={ammonia.risk.level}
        ammoniaStatus={
          ammonia.risk.direction ? t(issueKey('ammonia', ammonia.risk.direction)) : t('dashboard.noReading')
        }
        safeRange={formatSafeRange('ammonia', view.thresholds)}
        headline={headline}
        updatedText={t('common.updated', { time: timeAgo(latest, now) })}
      />

      {offlineNodes.map((v) => (
        <Banner
          key={v.node.device_id}
          tone="offline"
          icon="wifi-off"
          message={`${sectionName(v.node.node_location)}: ${t('offline.device', { time: formatTime(v.node.last_seen) })}`}
        />
      ))}

      <Card shape="section" style={styles.block}>
        <Text variant="title">{t('dashboard.whatToDo')}</Text>
        {advice.map((a) => (
          <View key={a.action} style={styles.adviceRow}>
            <Icon name={RISK_ICON[a.level]} size={22} color={colors.risk[a.level].fg} />
            <View style={styles.flex}>
              <Text variant="bodyStrong">{t(a.issue)}</Text>
              <Text>{t(a.action)}</Text>
            </View>
          </View>
        ))}
      </Card>

      <Button
        label={t('history.eventLog')}
        variant="outline"
        icon="format-list-bulleted"
        onPress={() => router.push('/events')}
      />
    </>,
  );
}

interface RiskSummaryCardProps {
  level: RiskLevel | null;
  ammonia: string;
  ammoniaLevel: RiskLevel | null;
  ammoniaStatus: string;
  safeRange: string;
  headline: string;
  updatedText: string;
}

/** Figma third card: fan disc · "MODERATE RISK" / "Ammonia Level: 22PPM". */
function RiskSummaryCard({
  level,
  ammonia,
  ammoniaLevel,
  ammoniaStatus,
  safeRange,
  headline,
  updatedText,
}: RiskSummaryCardProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const key = level ?? 'unknown';
  const c = colors.risk[key];
  const alarming = level === 'moderate' || level === 'high';
  const ammoniaKey = ammoniaLevel ?? 'unknown';
  return (
    <View
      style={styles.summaryWrap}
      accessible
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
      accessibilityLabel={[
        t(`risk.title.${key}`),
        headline,
        t('home.ammoniaLevel', { value: ammonia }),
        ammoniaStatus,
        t('dashboard.safeRange', { range: safeRange }),
        updatedText,
      ].join('. ')}
    >
      <View style={styles.summaryCard}>
        <View style={[styles.disc, alarming ? { backgroundColor: c.solid } : null]}>
          <Icon name={PARAM_ICON.ammonia} size={32} color={alarming ? c.onSolid : colors.text} />
        </View>
        <View style={styles.summaryText}>
          <View style={styles.titleRow}>
            <Icon name={RISK_ICON[key]} size={22} color={colors.text} />
            <Text variant="heading" style={styles.riskTitle}>
              {t(`risk.title.${key}`)}
            </Text>
          </View>
          <Text variant="label" align="center">
            {t('home.ammoniaLevel', { value: ammonia })}
          </Text>
        </View>
      </View>
      <View style={styles.statusRow}>
        <Icon name={RISK_ICON[ammoniaKey]} size={18} color={colors.risk[ammoniaKey].fg} />
        <Text
          variant="label"
          color={ammoniaLevel && ammoniaLevel !== 'low' ? colors.risk[ammoniaKey].fg : 'text'}
          style={styles.statusText}
        >
          {level === 'low' ? `${ammoniaStatus} · ${t('dashboard.safeRange', { range: safeRange })}` : headline}
        </Text>
        <Text variant="caption" color="textMuted">
          {updatedText}
        </Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    flex: { flex: 1 },
    houseRow: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, paddingHorizontal: t.spacing.xs },
    block: { gap: t.spacing.md },
    adviceRow: { flexDirection: 'row', gap: t.spacing.md, alignItems: 'flex-start' },
    summaryWrap: { gap: t.spacing.xs },
    summaryCard: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 88,
      paddingHorizontal: t.spacing.xl,
      paddingVertical: t.spacing.sm,
      gap: t.spacing.md,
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
    summaryText: { flex: 1, alignItems: 'center', gap: 2 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs },
    riskTitle: { fontSize: 20, lineHeight: 26 },
    statusRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: t.spacing.xs,
      paddingHorizontal: t.spacing.xl,
    },
    statusText: { flexGrow: 1, flexShrink: 1, flexBasis: 180 },
  }),
);
