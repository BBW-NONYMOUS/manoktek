import { router } from 'expo-router';
import type { ReactNode } from 'react';

import {
  Avatar,
  Banner,
  Button,
  DashboardSkeleton,
  EmptyState,
  NodeSelector,
  ParameterCard,
  SheetLayout,
} from '@/components';
import { NOTIFICATIONS_SHEET_HEIGHT, NotificationsSheet } from '@/features/alerts/NotificationsSheet';
import { useAuth } from '@/features/auth/AuthProvider';
import { BleProblems } from '@/features/ble/BleProblems';
import { useBle } from '@/features/ble/useBle';
import { useHouseView } from '@/features/dashboard/hooks';
import { sectionName } from '@/features/dashboard/labels';
import { withLiveSample, worstPerParameter, type NodeView } from '@/features/dashboard/model';
import { AmmoniaRiskCard } from '@/features/dashboard/AmmoniaRiskCard';
import { MenuButton } from '@/features/navigation/SideMenu';
import { SyncBanner } from '@/features/sync/SyncBanner';
import { useNow } from '@/hooks/useNow';
import { useT } from '@/i18n';
import { avatarUrl } from '@/lib/avatar';
import { formatSafeRange, formatTime, formatValue, timeAgo } from '@/lib/format';
import {
  AMMONIA_DETECTION_LIMIT_PPM,
  classifyReading,
  DEFAULT_THRESHOLDS,
  issueKey,
  type Parameter,
  type ParameterRisk,
  type ThresholdBand,
} from '@/shared/risk';

/**
 * Figma "Dashboard": avatar circle on the orange band, Temperature and
 * Humidity reading cards, the ammonia-risk card with the ammonia level, and
 * the Recent Notifications sheet docked at the bottom — nothing else, except
 * warnings while something is wrong (offline, sync, Bluetooth). Without a
 * registered house the same cards show the sensor connected over Bluetooth.
 */
export default function HomeScreen() {
  const t = useT();
  const now = useNow();
  const { profile } = useAuth();
  const view = useHouseView(now);
  const ble = useBle();
  const blePaired = ble.pairing !== null;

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
    if (blePaired) {
      return frame(
        <BleDashboard thresholds={view.thresholds.length ? view.thresholds : DEFAULT_THRESHOLDS} now={now} />,
      );
    }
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
        <>
          <EmptyState icon="barn" title={t('dashboard.noHouses')} message={t('ble.noRegisteredNodes')} />
          <Button
            label={t('ble.connectDirect')}
            icon="bluetooth"
            onPress={() => router.push('/(operator)/bluetooth')}
          />
        </>
      ),
    );
  }

  const { house, summary } = view;
  // The node this phone is connected to shows its live sample until it has a current 5-minute record.
  const liveSample = ble.state === 'connected' ? ble.lastSample : null;
  const liveAt = ble.lastSampleAt;
  const liveDeviceId = liveSample && liveAt !== null ? (ble.pairing?.deviceId ?? null) : null;
  const views = view.views.map((v) =>
    liveSample && liveAt !== null && v.node.device_id === liveDeviceId
      ? withLiveSample(v, liveSample, liveAt, view.thresholds, now)
      : v,
  );
  const selected = view.selected
    ? (views.find((v) => v.node.device_id === view.selected!.node.device_id) ?? view.selected)
    : null;
  const focus: NodeView[] = selected ? [selected] : views;
  const multiNode = views.length > 1;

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

      {view.houses.length > 1 ? (
        <NodeSelector
          label={t('dashboard.chooseHouse')}
          options={view.houses.map((h) => ({ id: h.id, label: h.name, level: view.houseLevels.get(h.id) ?? null }))}
          selected={house.id}
          onSelect={view.selectHouse}
        />
      ) : null}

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

      <AmmoniaRiskCard
        ammonia={formatValue('ammonia', ammonia.risk.value, !!ammonia.source?.node.ammonia_below_detection)}
        ammoniaLevel={ammonia.risk.level}
        ammoniaStatus={
          ammonia.risk.direction ? t(issueKey('ammonia', ammonia.risk.direction)) : t('dashboard.noReading')
        }
        safeRange={formatSafeRange('ammonia', view.thresholds)}
        updatedText={ammonia.updatedText}
      />

      {offlineNodes.map((v) => (
        <Banner
          key={v.node.device_id}
          tone="offline"
          icon="wifi-off"
          message={`${sectionName(v.node.node_location)}: ${t('offline.device', { time: formatTime(v.node.last_seen) })}`}
        />
      ))}
    </>,
  );
}

/** A live sample older than this (or no connection) is shown as stale. */
const BLE_STALE_MS = 60_000;

const finite = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? v : null);

/**
 * The dashboard cards for a sensor connected directly over Bluetooth (no
 * registered house): the latest live sample, classified with the thresholds.
 */
function BleDashboard({ thresholds, now }: { thresholds: readonly ThresholdBand[]; now: number }) {
  const t = useT();
  const ble = useBle();
  const s = ble.lastSample;
  const ammoniaValue = finite(s?.ammonia);
  const belowDetection = ammoniaValue !== null && ammoniaValue < AMMONIA_DETECTION_LIMIT_PPM;
  const c = classifyReading(
    {
      temperature: finite(s?.temperature),
      humidity: finite(s?.humidity),
      ammonia: ammoniaValue,
      ammoniaBelowDetection: belowDetection,
    },
    thresholds,
  );

  const connected = ble.state === 'connected';
  const stale = !connected || ble.lastSampleAt === null || now - ble.lastSampleAt > BLE_STALE_MS;
  const at = ble.lastSampleAt === null ? null : new Date(ble.lastSampleAt).toISOString();
  const updatedText = t('common.updated', { time: timeAgo(at, now) });

  const ammoniaText = formatValue('ammonia', c.ammonia.value, belowDetection);
  return (
    <>
      <BleProblems state={ble.state} onRetry={() => void ble.connect()} />
      {ble.state === 'reconnecting' || ble.state === 'idle' || ble.state === 'connecting' ? (
        <Banner
          tone="offline"
          icon="bluetooth-off"
          message={t(
            ble.state === 'reconnecting'
              ? 'ble.reconnecting'
              : ble.state === 'connecting'
                ? 'ble.connecting'
                : 'ble.notConnected',
          )}
        />
      ) : null}

      {(['temperature', 'humidity'] as const).map((p) => (
        <ParameterCard
          key={p}
          parameter={p}
          value={c[p].value}
          level={c[p].level}
          direction={c[p].direction}
          safeRange={formatSafeRange(p, thresholds)}
          updatedText={updatedText}
          stale={stale}
        />
      ))}

      <AmmoniaRiskCard
        ammonia={ammoniaText}
        ammoniaLevel={c.ammonia.level}
        ammoniaStatus={
          c.ammonia.direction
            ? t(issueKey('ammonia', c.ammonia.direction))
            : s && ammoniaValue === null
              ? t('ble.ammoniaUnavailable')
              : t('dashboard.noReading')
        }
        safeRange={formatSafeRange('ammonia', thresholds)}
        updatedText={updatedText}
      />
    </>
  );
}
