import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Alert, StyleSheet, Vibration, View } from 'react-native';

import {
  ActuatorToggle,
  Banner,
  Button,
  Card,
  ListRow,
  ListSkeleton,
  NodeSelector,
  SegmentedControl,
  SheetLayout,
  SwitchRow,
  Text,
} from '@/components';
import { api, ApiError, type ActuatorAction, type ActuatorType, type Profile, type ProfilePrefs } from '@/data';
import { qk } from '@/data/query-keys';
import { useAuth } from '@/features/auth/AuthProvider';
import { BleRelayControls } from '@/features/ble/BleRelayControls';
import { useBle } from '@/features/ble/useBle';
import { useActuatorStates, useRecentCommands, useSendCommand } from '@/features/controls/hooks';
import { feedbackFor, overrideUntil } from '@/features/controls/model';
import { useHouseView } from '@/features/dashboard/hooks';
import { syncPushMute } from '@/features/notifications/push';
import { sectionName } from '@/features/dashboard/labels';
import { useNow } from '@/hooks/useNow';
import { LANGUAGES, useT } from '@/i18n';
import { formatTime } from '@/lib/format';
import { useConnection } from '@/store/connection';
import { usePreferences, type Language, type ThemePreference } from '@/store/preferences';
import { makeStyles } from '@/theme';

/** Figma labels for the three relays (Fan · Heat Lamp · Lights). */
const ACTUATORS: { type: ActuatorType; label: string }[] = [
  { type: 'exhaust_fan', label: 'settings.fan' },
  { type: 'heat_lamp', label: 'settings.heatLamp' },
  { type: 'led_light', label: 'settings.lights' },
];

/**
 * Figma "Settings Tab": Controls (remote relay switches with confirmation,
 * pending/done feedback and an offline lock) and Notification toggles.
 */
export default function SettingsScreen() {
  const t = useT();
  const styles = useStyles();
  const now = useNow(5_000);
  const view = useHouseView(now);
  const queryClient = useQueryClient();
  const { profile, isAdmin } = useAuth();
  const prefs = usePreferences();
  const ble = useBle();

  // Controls act on ONE node: the selected one, else the node that needs action most.
  const node = view.selected ?? view.summary.worst?.view ?? view.views[0] ?? null;
  const deviceId = node?.node.device_id ?? null;
  const states = useActuatorStates(deviceId);
  const commands = useRecentCommands(deviceId);
  const send = useSendCommand(deviceId);
  const settings = useQuery({
    queryKey: qk.admin.settings,
    queryFn: () => api.getAlertSettings(),
    staleTime: 10 * 60_000,
  });

  // Optimistic: the switch flips at once; the old value comes back if saving fails.
  const save = useMutation({
    mutationFn: (p: Partial<ProfilePrefs>) => api.updateMyProfile(p),
    onMutate: async (p) => {
      await queryClient.cancelQueries({ queryKey: qk.profile });
      const previous = queryClient.getQueriesData<Profile>({ queryKey: qk.profile });
      queryClient.setQueriesData<Profile>({ queryKey: qk.profile }, (old) => (old ? { ...old, ...p } : old));
      return { previous };
    },
    onSuccess: (p) => queryClient.setQueriesData({ queryKey: qk.profile }, p),
    onError: (e, _p, ctx) => {
      ctx?.previous.forEach(([key, data]) => queryClient.setQueryData(key, data));
      Alert.alert(t('common.errorTitle'), e instanceof ApiError ? e.message : String(e));
    },
  });

  const offline = node?.health === 'offline';
  const phoneOnline = useConnection((s) => s.online);
  const overrideMinutes = settings.data?.manual_override_minutes ?? 30;

  const request = (actuator: ActuatorType, next: ActuatorAction) => {
    const name = t(`controls.${actuator}`);
    Alert.alert(
      t('controls.confirmTitle', { state: t(`controls.${next}`), name: name.toLowerCase() }),
      [
        actuator === 'led_light'
          ? t('controls.confirmBodyLed')
          : t('controls.confirmBody', { minutes: overrideMinutes }),
        phoneOnline ? null : t('controls.queuedConfirm', { minutes: settings.data?.offline_command_max_minutes ?? 10 }),
      ]
        .filter(Boolean)
        .join('\n\n'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: next === 'on' ? t('controls.turnOn') : t('controls.turnOff'),
          onPress: () =>
            send.mutate(
              { actuator, action: next },
              { onError: (e) => Alert.alert(t('common.errorTitle'), e instanceof ApiError ? e.message : String(e)) },
            ),
        },
      ],
    );
  };

  const changeVibrate = (on: boolean) => {
    prefs.setVibrate(on);
    if (on) Vibration.vibrate(200); // let the user feel what an alert will do
  };

  const changeMute = (muted: boolean) => {
    prefs.setMuteAlarm(muted);
    void syncPushMute(muted);
  };

  const changeLanguage = (l: Language) => {
    prefs.setLanguage(l);
    save.mutate({ language: l });
  };

  return (
    <SheetLayout
      emblem={null}
      band="short"
      onRefresh={() => void Promise.all([states.refetch(), commands.refetch(), view.refetch()])}
      refreshing={states.isRefetching}
    >
      <Card shape="section" style={styles.section}>
        <Text variant="title" accessibilityRole="header">
          {t('settings.controls')}
        </Text>
        {/* The side menu follows the Figma (Analytics, Settings, About, Help); Bluetooth lives here. */}
        <ListRow icon="bluetooth" title={t('menu.bluetooth')} onPress={() => router.push('/bluetooth')} />

        {ble.pairing || (!view.isLoading && !node) ? (
          <BleRelayControls />
        ) : view.isLoading ? (
          <ListSkeleton rows={3} />
        ) : !node ? (
          <Text color="textMuted">{t('dashboard.noHousesHint')}</Text>
        ) : (
          <>
            {view.views.length > 1 ? (
              <NodeSelector
                label={t('dashboard.sections')}
                options={view.views.map((v) => ({
                  id: v.node.device_id,
                  label: t(`location.${v.node.node_location}`),
                  level: v.classification.overall,
                  offline: v.health === 'offline',
                }))}
                selected={node.node.device_id}
                onSelect={view.selectNode}
              />
            ) : null}
            <Text variant="caption" color="textMuted">
              {t('settings.node', {
                name: view.views.length > 1 ? sectionName(node.node.node_location) : node.node.device_name,
              })}
            </Text>
            {offline ? (
              <Banner
                tone="offline"
                icon="wifi-off"
                message={t('offline.device', { time: formatTime(node.node.last_seen) })}
              />
            ) : null}
            {states.error ? (
              <Banner tone="danger" icon="cloud-off-outline" message={states.error.message} />
            ) : states.isPending ? (
              <ListSkeleton rows={3} />
            ) : (
              ACTUATORS.map(({ type, label }) => {
                const s = states.data?.find((x) => x.actuator_type === type);
                const until = overrideUntil(commands.data ?? [], type, now);
                return (
                  <ActuatorToggle
                    key={type}
                    type={type}
                    label={t(label)}
                    state={s?.action ?? null}
                    sourceText={
                      s
                        ? t('controls.setBy', {
                            source: t(`controls.${s.trigger_source}`),
                            time: formatTime(s.executed_at),
                          })
                        : t('controls.noActivity')
                    }
                    overrideText={until ? t('controls.manualUntil', { time: formatTime(until) }) : undefined}
                    feedback={feedbackFor(commands.data ?? [], type, now)}
                    // Without internet the command is queued (see controls.queuedConfirm), so only a
                    // sensor known to be offline disables the switch.
                    disabledReason={phoneOnline && offline ? t('controls.offlineDisabled') : undefined}
                    onRequestChange={(next) => request(type, next)}
                  />
                );
              })
            )}
            <Text variant="caption" color="textMuted">
              {t('controls.autoHelp')}
            </Text>
          </>
        )}
      </Card>

      <Card shape="section" style={styles.section}>
        <Text variant="title" accessibilityRole="header">
          {t('settings.notification')}
        </Text>
        <SwitchRow large label={t('settings.vibration')} value={prefs.vibrate} onChange={changeVibrate} />
        <SwitchRow
          large
          label={t('settings.muteAlarm')}
          hint={t('settings.muteHint')}
          value={prefs.muteAlarm}
          onChange={changeMute}
        />
        <View style={styles.divider} />
        <SwitchRow
          label={t('profile.notifyHigh')}
          hint={t('profile.notifyHighHint')}
          value
          onChange={() => undefined}
          disabled
        />
        <SwitchRow
          label={t('settings.moderateAlerts')}
          value={profile?.notify_moderate ?? true}
          onChange={(v) => save.mutate({ notify_moderate: v })}
        />
        <SwitchRow
          label={t('settings.deviceAlerts')}
          value={profile?.notify_device ?? true}
          onChange={(v) => save.mutate({ notify_device: v })}
        />
      </Card>

      <Card shape="section" style={styles.section}>
        <Text variant="title" accessibilityRole="header">
          {t('settings.preferences')}
        </Text>
        <Text variant="bodyStrong">{t('profile.language')}</Text>
        <SegmentedControl
          accessibilityLabel={t('profile.language')}
          options={LANGUAGES.map((l) => ({ value: l, label: t(`language.${l}`) }))}
          value={prefs.language}
          onChange={changeLanguage}
        />
        <Text variant="bodyStrong">{t('profile.theme')}</Text>
        <SegmentedControl<ThemePreference>
          accessibilityLabel={t('profile.theme')}
          options={(['system', 'light', 'dark'] as const).map((v) => ({
            value: v,
            label: t(`profile.themeOption.${v}`),
          }))}
          value={prefs.theme}
          onChange={prefs.setTheme}
        />
        {isAdmin ? (
          <ListRow icon="shield-account" title={t('menu.admin')} onPress={() => router.push('/admin')} />
        ) : null}
      </Card>

      <View style={styles.returnRow}>
        <Button
          label={t('menu.returnBack')}
          variant="tonal"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      </View>
    </SheetLayout>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    section: { gap: t.spacing.sm, marginHorizontal: -t.spacing.lg, paddingHorizontal: t.spacing.xl },
    divider: { height: 1, backgroundColor: t.colors.border, marginVertical: t.spacing.xs },
    returnRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: t.spacing.xl },
  }),
);
