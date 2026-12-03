import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, RISK_ICON, Text } from '@/components';
import { api } from '@/data';
import { qk } from '@/data/query-keys';
import { useT } from '@/i18n';
import { formatTime } from '@/lib/format';
import { elevation, makeStyles, useTheme } from '@/theme';

import { useLocalAlerts } from './hooks';
import { mergeAlerts } from './local-alerts';

/** Height of the collapsed sheet (without the bottom inset) — screens pad their content by this. */
export const NOTIFICATIONS_SHEET_HEIGHT = 128;

/** Latest alerts, shared with the unread count in the side menu. */
export function useRecentAlerts() {
  return useQuery({ queryKey: [...qk.alerts, 'list'], queryFn: () => api.getAlerts({ limit: 50 }) });
}

/**
 * Figma "Recent Notifications" panel docked at the bottom of the dashboard
 * and analytics screens. Tap the header to show the two latest alerts.
 */
export function NotificationsSheet({ initiallyOpen = false }: { initiallyOpen?: boolean }) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(initiallyOpen);
  const alerts = useRecentAlerts();
  const local = useLocalAlerts();
  const all = useMemo(() => mergeAlerts(alerts.data ?? [], local), [alerts.data, local]);
  const recent = all.slice(0, 2);
  const unread = all.filter((a) => a.status === 'unread').length;

  return (
    <View style={[styles.sheet, { paddingBottom: insets.bottom + 14 }]}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${t('home.recent')}${unread ? `, ${t('alerts.unreadCount', { count: unread })}` : ''}`}
        accessibilityHint={open ? t('home.collapse') : t('home.expand')}
        style={styles.header}
      >
        <Icon name={open ? 'chevron-down' : 'chevron-up'} size={30} color={colors.text} />
        <View style={styles.titleRow}>
          <Icon name="bell" size={24} color={colors.text} />
          <Text variant="heading">{t('home.recent')}</Text>
          {unread ? (
            <View style={[styles.badge, { backgroundColor: colors.risk.high.solid }]}>
              <Text variant="label" color={colors.risk.high.onSolid}>
                {unread}
              </Text>
            </View>
          ) : null}
        </View>
      </Pressable>

      {open ? (
        <View style={styles.list}>
          {recent.length === 0 ? (
            <Text color="textMuted" align="center">
              {t('home.noRecent')}
            </Text>
          ) : (
            recent.map((a) => (
              <Pressable
                key={a.id}
                onPress={() => router.push({ pathname: '/alert/[id]', params: { id: String(a.id) } })}
                accessibilityRole="button"
                accessibilityLabel={`${t(`risk.badge.${a.risk_level}`)}. ${formatTime(a.created_at)}: ${a.message}`}
                style={styles.item}
              >
                <Icon name={RISK_ICON[a.risk_level]} size={30} color={colors.text} />
                <Text style={styles.flex}>
                  <Text variant="bodyStrong" style={styles.time}>
                    {`${t(`risk.badge.${a.risk_level}`)} · ${formatTime(a.created_at)}`}
                  </Text>
                  {`: ${a.message}`}
                </Text>
              </Pressable>
            ))
          )}
        </View>
      ) : null}

      <Pressable onPress={() => router.push('/alerts')} accessibilityRole="link" hitSlop={10} style={styles.linkWrap}>
        <Text variant="label" color="link" style={styles.link}>
          {t('home.viewAll')}
        </Text>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: t.colors.surface,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderTopLeftRadius: t.radius.pill,
      borderTopRightRadius: t.radius.pill,
      paddingTop: t.spacing.xs,
      paddingHorizontal: t.spacing.lg,
      gap: t.spacing.sm,
      ...elevation,
    },
    header: { alignItems: 'center', minHeight: t.touchTarget },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
    badge: {
      minWidth: 26,
      height: 26,
      borderRadius: 13,
      paddingHorizontal: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    list: { gap: t.spacing.md, paddingVertical: t.spacing.xs },
    item: { flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.sm },
    time: { fontFamily: t.typography.heading.fontFamily },
    flex: { flex: 1 },
    linkWrap: { alignSelf: 'center', minHeight: 32, justifyContent: 'center' },
    link: { textDecorationLine: 'underline', fontFamily: t.typography.heading.fontFamily },
  }),
);
