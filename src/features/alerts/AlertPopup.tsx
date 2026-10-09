import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Vibration, View } from 'react-native';

import { Button, RiskBanner } from '@/components';
import type { AlertWithNode } from '@/data';
import { useAuth } from '@/features/auth/AuthProvider';
import { sectionName } from '@/features/dashboard/labels';
import { useT } from '@/i18n';
import { usePreferences } from '@/store/preferences';
import { makeStyles, useTheme } from '@/theme';

import { wantsAlert } from './model';
import { useRecentAlerts } from './NotificationsSheet';

/** Buzz for a new alert when Settings › Vibration is on (longer for High risk). */
function vibrateFor(alert: AlertWithNode) {
  if (!usePreferences.getState().vibrate) return;
  if (alert.risk_level === 'high') Vibration.vibrate([0, 400, 200, 400]);
  else void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
}

/**
 * Shows the Figma "Alert: … Risk Detected!" card when a new health alert
 * arrives while the app is open (alerts already present at launch are not
 * replayed). Tap to open the alert, or dismiss. Follows the Settings ›
 * Notification toggles.
 */
export function AlertPopupHost() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const alerts = useRecentAlerts();
  const { profile } = useAuth();
  const newest = useRef<number | null>(null);
  const [shown, setShown] = useState<AlertWithNode | null>(null);

  useEffect(() => {
    const list = alerts.data;
    if (!list) return;
    const top = list.reduce((max, a) => Math.max(max, a.id), 0);
    if (newest.current === null) {
      newest.current = top; // first load: remember, don't pop up
      return;
    }
    const fresh = list.filter(
      (a) =>
        a.id > (newest.current ?? 0) && a.status === 'unread' && a.alert_type !== 'actuator' && wantsAlert(profile, a),
    );
    newest.current = Math.max(newest.current, top);
    if (!fresh.length) return;
    const latest = fresh.sort((a, b) => b.id - a.id)[0];
    vibrateFor(latest);
    setShown(latest);
  }, [alerts.data, profile]);

  if (!shown) return null;
  const where = sectionName(shown.node_location);
  const open = () => {
    const id = shown.id;
    setShown(null);
    router.push({ pathname: '/alert/[id]', params: { id: String(id) } });
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => setShown(null)} statusBarTranslucent>
      <Pressable
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}
        onPress={() => setShown(null)}
        accessibilityLabel={t('alertPopup.dismiss')}
      />
      <View style={styles.center} pointerEvents="box-none">
        <Pressable onPress={open} accessibilityRole="button" accessibilityHint={t('alertPopup.open')}>
          <RiskBanner
            level={shown.risk_level}
            message={shown.message}
            detail={[where, shown.house_name].filter(Boolean).join(' · ')}
          />
        </Pressable>
        <View style={styles.actions}>
          <Button label={t('alertPopup.dismiss')} variant="secondary" compact onPress={() => setShown(null)} />
          <Button label={t('alertPopup.open')} variant="primary" compact onPress={open} />
        </View>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    center: { flex: 1, justifyContent: 'center', padding: t.spacing.lg, gap: t.spacing.lg },
    actions: { flexDirection: 'row', justifyContent: 'center', gap: t.spacing.md },
  }),
);
