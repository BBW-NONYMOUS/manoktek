import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, AppState, Pressable, StyleSheet, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, Text } from '@/components';
import { api, ApiError } from '@/data';
import { qk } from '@/data/query-keys';
import { useAuth } from '@/features/auth/AuthProvider';
import { useBle } from '@/features/ble/useBle';
import { useNodeStatuses, useThresholds } from '@/features/dashboard/hooks';
import { sectionName } from '@/features/dashboard/labels';
import { notifyLocally } from '@/features/notifications/push';
import { useNow } from '@/hooks/useNow';
import { t as translate, useT } from '@/i18n';
import { formatValue } from '@/lib/format';
import { DEFAULT_THRESHOLDS, type RiskLevel, type ThresholdBand } from '@/shared/risk';
import { usePreferences } from '@/store/preferences';
import { elevation, makeStyles, useTheme } from '@/theme';

import { useAcknowledge, useLocalAlerts } from './hooks';
import { isDirectDevice, isLocalAlertId, useLocalAlertStore } from './local-alerts';
import { useRecentAlerts } from './NotificationsSheet';
import { RiskAlertDialog, type CurrentReading } from './RiskAlertDialog';
import {
  acknowledgeEpisode,
  acknowledgeSeen,
  adviceForEvent,
  applyAlerts,
  applyLive,
  attachAlerts,
  DEFAULT_REMIND_MINUTES,
  DEFAULT_SAMPLE_CONFIRM,
  enqueue,
  INITIAL_TRACKER,
  observeNodes,
  observeSample,
  postponeEpisode,
  type LiveObservation,
  type Recovery,
  type RiskEvent,
  type SampleStreaks,
  type Step,
  type TrackerState,
} from './risk-events';

/** How long the "back to normal" message stays on screen. */
const RECOVERY_NOTICE_MS = 15_000;

/**
 * Buzz for a new pop-up when Settings › Vibration is on (longer for High).
 * Mute Alarm only silences sound; the pop-up itself always appears.
 */
function vibrateFor(level: RiskLevel) {
  if (!usePreferences.getState().vibrate) return;
  if (level === 'high') Vibration.vibrate([0, 400, 200, 400]);
  else void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
}

/** "High risk — Too hot (36.2 °C)", in the app's language, for alerts saved on this phone. */
function directAlertMessage(e: RiskEvent, thresholds: readonly ThresholdBand[]): string {
  const { issueKey } = adviceForEvent(e, thresholds);
  const issue = issueKey ? translate(issueKey) : translate(`param.${e.parameter ?? 'temperature'}`);
  if (!e.parameter || e.value === null) return `${translate(`risk.badge.${e.level}`)} — ${issue}`;
  const value = formatValue(e.parameter, e.value, e.belowDetection);
  return `${translate(`risk.badge.${e.level}`)} — ${issue} (${e.estimated ? translate('alertPopup.estimate', { value }) : value})`;
}

/**
 * Watches saved alerts and the live readings of every node, and pops up the
 * risk dialog (see risk-events.ts for when). "I Understand" acknowledges the
 * saved alert(s); "Remind me later" only closes the pop-up — the alert stays
 * unread in Alerts, and a High condition comes back after the alert settings'
 * notification interval if it is still High.
 */
export function AlertPopupHost() {
  const t = useT();
  const alerts = useRecentAlerts();
  const nodes = useNodeStatuses();
  const thresholds = useThresholds();
  const settings = useQuery({
    queryKey: qk.admin.settings,
    queryFn: () => api.getAlertSettings(),
    staleTime: 10 * 60_000,
  });
  const { profile, session } = useAuth();
  const localAlerts = useLocalAlerts();
  const now = useNow(30_000);
  const ack = useAcknowledge();
  const ble = useBle();

  const tracker = useRef<TrackerState>(INITIAL_TRACKER);
  const [queue, setQueue] = useState<RiskEvent[]>([]);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const remindMinutes = settings.data?.notification_interval_minutes ?? DEFAULT_REMIND_MINUTES;
  const sampleConfirm = settings.data?.critical_confirm_readings ?? DEFAULT_SAMPLE_CONFIRM;

  const ownerRef = useRef<string | null>(null);
  const bandsRef = useRef<readonly ThresholdBand[]>(DEFAULT_THRESHOLDS);
  useEffect(() => {
    ownerRef.current = session?.userId ?? null;
    bandsRef.current = thresholds.data?.length ? thresholds.data : DEFAULT_THRESHOLDS;
  }, [session?.userId, thresholds.data]);
  /** The alert saved on this phone for each direct-sensor condition, at its level. */
  const recorded = useRef(new Map<string, { level: RiskLevel; id: number }>());

  /**
   * A sensor connected directly over Bluetooth has no server alerts: save its
   * pop-up in Alerts (once per condition and level — a reminder reuses it),
   * and show a phone notification when the app is in the background.
   */
  const saveDirect = useCallback((e: RiskEvent): RiskEvent => {
    const owner = ownerRef.current;
    if (!isDirectDevice(e.deviceId) || !owner) return e;
    const prev = recorded.current.get(e.key);
    let id = prev && prev.level === e.level ? prev.id : null;
    if (id === null) {
      const message = directAlertMessage(e, bandsRef.current);
      const newId = useLocalAlertStore.getState().add(e, owner, message);
      id = newId;
      recorded.current.set(e.key, { level: e.level, id: newId });
      if (AppState.currentState !== 'active') {
        void notifyLocally({
          title: translate(`alertPopup.title.${e.level}`),
          body: message,
          level: e.level,
          alertId: newId,
        });
      }
    }
    const alertIds = [...new Set([...e.alertIds, id])];
    const ep = tracker.current.episodes[e.key];
    if (ep)
      tracker.current = { ...tracker.current, episodes: { ...tracker.current.episodes, [e.key]: { ...ep, alertIds } } };
    return { ...e, alertIds };
  }, []);

  const receive = useCallback(
    (step: Step) => {
      tracker.current = step.state;
      const show = step.show.map(saveDirect);
      // A condition back to normal starts a new alert next time.
      for (const key of recorded.current.keys()) if (!tracker.current.episodes[key]) recorded.current.delete(key);
      if (step.attached.length) setQueue((q) => attachAlerts(q, step.attached));
      if (show.length) {
        setQueue((q) => enqueue(q, show));
        vibrateFor(show.some((e) => e.level === 'high') ? 'high' : 'moderate');
      }
      const back = step.recovered.at(-1);
      if (back) setRecovery(back);
    },
    [saveDirect],
  );

  useEffect(() => {
    if (!alerts.data) return;
    receive(applyAlerts(tracker.current, alerts.data, { profile, now: Date.now() }));
    // Acknowledged elsewhere (Alerts screen, another phone): no need to ask again.
    const seen = new Set([...alerts.data, ...localAlerts].filter((a) => a.status === 'acknowledged').map((a) => a.id));
    tracker.current = acknowledgeSeen(tracker.current, seen);
    setQueue((q) => {
      const next = q.filter((e) => e.alertIds.length === 0 || !e.alertIds.every((id) => seen.has(id)));
      return next.length === q.length ? q : next;
    });
  }, [alerts.data, localAlerts, profile, receive]);

  const observations = useMemo(
    () => (nodes.data && thresholds.data ? observeNodes(nodes.data, thresholds.data, now) : null),
    [nodes.data, thresholds.data, now],
  );

  useEffect(() => {
    if (observations) receive(applyLive(tracker.current, observations, { profile, now }));
  }, [observations, profile, now, receive]);

  // A sensor connected directly over Bluetooth (not registered to a node) has no
  // saved readings, so its live samples are watched here, as on the dashboard.
  const direct = ble.pairing && ble.pairing.deviceId === null ? ble.pairing.peripheralId : null;
  const live = direct && ble.state === 'connected' && ble.lastSample && ble.lastSampleAt !== null;
  const directBands = thresholds.data?.length ? thresholds.data : DEFAULT_THRESHOLDS;
  const directId = `direct:${direct}`;
  const directLabel = t('alertPopup.directSensor');
  const streaks = useRef<SampleStreaks>({});
  useEffect(() => {
    if (!live || !ble.lastSample || ble.lastSampleAt === null) {
      streaks.current = {};
      return;
    }
    const r = observeSample(streaks.current, ble.lastSample, new Date(ble.lastSampleAt).toISOString(), directBands, {
      deviceId: directId,
      label: directLabel,
      confirm: sampleConfirm,
    });
    streaks.current = r.streaks;
    receive(applyLive(tracker.current, r.observations, { profile, now: Date.now() }));
    // One pass per new sample.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, ble.lastSampleAt]);

  // "Now" in the pop-up: the latest sample as it is, confirmed or not.
  const directNow: LiveObservation[] = useMemo(
    () =>
      live && ble.lastSample && ble.lastSampleAt !== null
        ? observeSample({}, ble.lastSample, new Date(ble.lastSampleAt).toISOString(), directBands, {
            deviceId: directId,
            label: directLabel,
            confirm: 1,
          }).observations
        : [],
    [live, ble.lastSample, ble.lastSampleAt, directBands, directId, directLabel],
  );

  const shown = queue[0] ?? null;
  const current: CurrentReading | null = useMemo(() => {
    const o = shown && [...(observations ?? []), ...directNow].find((x) => x.key === shown.key);
    return o ? { level: o.level, value: o.value, belowDetection: o.belowDetection } : null;
  }, [shown, observations, directNow]);

  const close = (key: string) => setQueue((q) => q.filter((e) => e.key !== key));

  const understand = (e: RiskEvent) => {
    close(e.key);
    tracker.current = acknowledgeEpisode(tracker.current, e.key);
    if (e.alertIds.length === 0) return;
    Promise.all(e.alertIds.map((id) => ack.mutateAsync(id))).catch((err: unknown) =>
      Alert.alert(t('common.errorTitle'), err instanceof ApiError ? err.message : String(err)),
    );
  };

  const later = (e: RiskEvent) => {
    close(e.key);
    tracker.current = postponeEpisode(tracker.current, e.key, Date.now(), remindMinutes);
  };

  const details = (e: RiskEvent) => {
    later(e);
    // The newest alert: server ids count up, ids saved on this phone count down.
    const id = e.alertIds.some(isLocalAlertId) ? Math.min(...e.alertIds) : Math.max(...e.alertIds);
    router.push({ pathname: '/alert/[id]', params: { id: String(id) } });
  };

  return (
    <>
      {recovery && !shown ? <RecoveryNotice recovery={recovery} onClose={() => setRecovery(null)} /> : null}
      {shown ? (
        <RiskAlertDialog
          event={shown}
          thresholds={directBands}
          current={current}
          waiting={queue.length - 1}
          remindMinutes={remindMinutes}
          onUnderstand={() => understand(shown)}
          onDetails={shown.alertIds.length ? () => details(shown) : undefined}
          onLater={() => later(shown)}
        />
      ) : null}
    </>
  );
}

/** Non-blocking "back to normal" message at the top of the screen. */
function RecoveryNotice({ recovery, onClose }: { recovery: Recovery; onClose: () => void }) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const c = colors.risk.low;
  const message = t('alertPopup.recovered', {
    param: t(`param.${recovery.parameter}`),
    section: [recovery.location ? sectionName(recovery.location) : null, recovery.houseName]
      .filter(Boolean)
      .join(' · '),
  });

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(`${message}. ${t('alertPopup.recoveredHint')}`);
    const timer = setTimeout(onClose, RECOVERY_NOTICE_MS);
    return () => clearTimeout(timer);
    // One announcement and timer per recovery.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recovery]);

  return (
    <View style={[styles.wrap, { top: insets.top + 8 }]} pointerEvents="box-none">
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={`${message}. ${t('alertPopup.recoveredHint')}`}
        accessibilityHint={t('alertPopup.closeNotice')}
        style={[styles.notice, { backgroundColor: c.bg, borderColor: c.fg }]}
      >
        <Icon name="check-circle" size={32} color={c.fg} />
        <View style={styles.flex}>
          <Text variant="bodyStrong" color={c.fg}>
            {message}
          </Text>
          <Text variant="caption" color={c.fg}>
            {t('alertPopup.recoveredHint')}
          </Text>
        </View>
        <Icon name="close" size={24} color={c.fg} />
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    wrap: { position: 'absolute', left: t.spacing.lg, right: t.spacing.lg },
    notice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.spacing.md,
      padding: t.spacing.md,
      borderRadius: t.radius.lg,
      borderWidth: 2,
      minHeight: t.touchTarget,
      ...elevation,
    },
    flex: { flex: 1, gap: t.spacing.xxs },
  }),
);
