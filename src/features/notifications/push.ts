import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import * as Haptics from 'expo-haptics';
import type { NotificationResponse } from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { api } from '@/data';
import { env, hasBackend } from '@/lib/env';
import { t } from '@/i18n';
import { usePreferences } from '@/store/preferences';

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const notificationsAvailable = Platform.OS !== 'web' && !(Platform.OS === 'android' && isExpoGo);
type NotificationsModule = typeof import('expo-notifications');
let loadedNotifications: NotificationsModule | null = null;

function notifications(): NotificationsModule {
  if (!loadedNotifications) {
    // Android Expo Go logs an error as soon as this module is imported.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loadedNotifications = require('expo-notifications') as NotificationsModule;
  }
  return loadedNotifications;
}

/**
 * Android notification channels (users can tune each one in system settings):
 *   critical       — High / Critical risk: max importance, sound, vibration
 *   warnings       — Moderate risk: default importance
 *   device-status  — offline sensors, failed commands: low importance
 *   critical-silent, warnings-silent — the same without sound, used while
 *                    Settings › Mute Alarm is on (Android fixes a channel's
 *                    sound when it is created, so muting needs its own channel)
 * Channel ids must match `channelFor()` in supabase/functions/send-push.
 */
export async function setupNotificationChannels() {
  if (!notificationsAvailable) return;
  const Notifications = notifications();
  // Foreground alerts follow this phone's Settings › Notification toggles.
  Notifications.setNotificationHandler({
    handleNotification: async () => {
      const { muteAlarm, vibrate } = usePreferences.getState();
      if (vibrate) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: !muteAlarm, shouldSetBadge: false };
    },
  });
  if (Platform.OS !== 'android') return;
  // Omit sound to use Android's system default; SDK 58 validates strings as custom files.
  await Notifications.setNotificationChannelAsync('critical', {
    name: t('push.channels.critical'),
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 400, 200, 400],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: false,
  });
  await Notifications.setNotificationChannelAsync('warnings', {
    name: t('push.channels.warnings'),
    importance: Notifications.AndroidImportance.DEFAULT,
  });
  await Notifications.setNotificationChannelAsync('device-status', {
    name: t('push.channels.device'),
    importance: Notifications.AndroidImportance.LOW,
  });
  await Notifications.setNotificationChannelAsync('critical-silent', {
    name: t('push.channels.criticalSilent'),
    importance: Notifications.AndroidImportance.MAX,
    sound: null,
    vibrationPattern: [0, 400, 200, 400],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: false,
  });
  await Notifications.setNotificationChannelAsync('warnings-silent', {
    name: t('push.channels.warningsSilent'),
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: null,
  });
}

let registeredToken: string | null = null;

/**
 * Ask permission, get the Expo push token and store it in `push_tokens`.
 * Called after login and on every app start (tokens can rotate).
 * Requires a physical device and a development/production build — Expo Go
 * on Android no longer supports remote push.
 */
export async function registerForPush(): Promise<string | null> {
  if (!notificationsAvailable || isExpoGo || !Device.isDevice || !hasBackend) return null;
  try {
    const Notifications = notifications();
    const current = await Notifications.getPermissionsAsync();
    let granted = current.granted;
    if (!granted && current.canAskAgain) granted = (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return null;

    const projectId =
      env.easProjectId ||
      (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ||
      Constants.easConfig?.projectId;
    if (!projectId) {
      console.warn('Push disabled: set EXPO_PUBLIC_EAS_PROJECT_ID (run `eas init`).');
      return null;
    }
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api.registerPushToken(token, Platform.OS, usePreferences.getState().muteAlarm);
    registeredToken = token;
    return token;
  } catch (err) {
    console.warn('Push registration failed', err);
    return null;
  }
}

/**
 * Tell the server this phone's Mute Alarm changed, so pushes received while
 * the app is closed are silent too. If it fails (no internet), the next app
 * start re-sends it through registerForPush().
 */
export async function syncPushMute(muted: boolean) {
  if (!registeredToken) return;
  await api
    .registerPushToken(registeredToken, Platform.OS, muted)
    .catch((err) => console.warn('Push mute sync failed', err));
}

/** Forget this phone's token on logout so the next user does not get our alerts. */
export async function unregisterPush() {
  if (!registeredToken) return;
  await api.removePushToken(registeredToken).catch(() => undefined);
  registeredToken = null;
}

/**
 * Show a phone notification for an alert raised on this phone (a sensor
 * connected directly over Bluetooth has no server to send a push). Uses the
 * same channels as pushes and follows Mute Alarm. Never asks for permission:
 * it is called while the app is in the background.
 */
export async function notifyLocally({
  title,
  body,
  level,
  alertId,
}: {
  title: string;
  body: string;
  level: 'low' | 'moderate' | 'high';
  alertId: number;
}): Promise<void> {
  if (!notificationsAvailable) return;
  try {
    const Notifications = notifications();
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    const muted = usePreferences.getState().muteAlarm;
    const channel = level === 'high' ? 'critical' : 'warnings';
    await Notifications.scheduleNotificationAsync({
      content: { title, body, data: { alertId }, sound: !muted },
      trigger: Platform.OS === 'android' ? { channelId: muted ? `${channel}-silent` : channel } : null,
    });
  } catch (err) {
    console.warn('Local notification failed', err);
  }
}

/** Server alerts have positive ids; alerts saved on this phone negative ones. */
function alertIdFrom(response: NotificationResponse | null | undefined): number | null {
  const data = response?.notification.request.content.data as { alertId?: number | string } | undefined;
  const id = Number(data?.alertId);
  return Number.isInteger(id) && id !== 0 ? id : null;
}

function openAlert(response: NotificationResponse | null | undefined) {
  const id = alertIdFrom(response);
  if (id) router.push({ pathname: '/alert/[id]', params: { id: String(id) } });
}

/** The last tap already opened. Kept for the whole app run, so signing out and in does not open it again. */
let handled: string | null = null;

/**
 * Tapping a push notification opens the matching alert detail — both when the
 * app is running and when the tap launched the app from a closed state.
 */
export function useNotificationDeepLinks(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !notificationsAvailable) return;
    const Notifications = notifications();
    const open = (r: NotificationResponse | null) => {
      const key = r?.notification.request.identifier ?? null;
      if (!r || key === handled) return;
      handled = key;
      openAlert(r);
    };
    void Notifications.getLastNotificationResponseAsync().then(open);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [enabled]);
}
