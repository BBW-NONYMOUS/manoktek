import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Animated, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';

import { Avatar, BandButton, Logo, Text } from '@/components';
import { useAuth } from '@/features/auth/AuthProvider';
import { useT } from '@/i18n';
import { avatarUrl } from '@/lib/avatar';
import { useSyncStatus } from '@/offline/status';
import { usePreferences } from '@/store/preferences';
import { elevation, makeStyles, useTheme } from '@/theme';

const PANEL_WIDTH = 260;

/** Open/close state of the side menu (opened by the ☰ button on any screen). */
export const useSideMenu = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

interface Item {
  label: string;
  href: Href;
}

/**
 * Figma "Side Bar Burger Open": white panel with an orange outline, the
 * logo, peach menu rows, and the account footer (Switch Account / Log out).
 * Mounted once in the operator layout.
 */
export function SideMenu() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { open, setOpen } = useSideMenu();
  const { profile, isAdmin, signOut } = useAuth();
  const [visible, setVisible] = useState(open);
  const [x] = useState(() => new Animated.Value(-PANEL_WIDTH));

  useEffect(() => {
    Animated.timing(x, { toValue: open ? 0 : -PANEL_WIDTH, duration: 220, useNativeDriver: true }).start(
      ({ finished }) => {
        if (finished && !open) setVisible(false);
      },
    );
  }, [open, x]);

  const items: Item[] = [
    { label: t('menu.analytics'), href: '/analytics' },
    { label: t('menu.bluetooth'), href: '/bluetooth' },
    { label: t('menu.settings'), href: '/settings' },
    { label: t('menu.about'), href: '/about' },
    { label: t('menu.help'), href: '/help' },
    ...(isAdmin ? [{ label: t('menu.admin'), href: '/admin' as Href }] : []),
  ];

  const go = (href: Href) => {
    setOpen(false);
    router.push(href);
  };

  const logout = (forget: boolean) => {
    // Changes made offline live only on this phone until they sync.
    const { pending, issues } = useSyncStatus.getState();
    const unsynced = pending + issues;
    showLogoutConfirm(forget, unsynced > 0 ? t('sync.unsyncedLogout', { count: unsynced }) : undefined);
  };

  const showLogoutConfirm = (forget: boolean, warning: string | undefined) =>
    Alert.alert(t('more.logoutConfirm'), warning, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: forget ? t('menu.switchAccount') : t('menu.logout'),
        style: 'destructive',
        onPress: () => {
          setOpen(false);
          if (forget) usePreferences.getState().setLastAccount(null);
          void signOut();
        },
      },
    ]);

  const name = profile?.full_name || profile?.username;

  return (
    <Modal
      visible={open || visible}
      onShow={() => {
        if (open) setVisible(true);
      }}
      transparent
      animationType="none"
      onRequestClose={() => setOpen(false)}
      statusBarTranslucent
    >
      <Pressable
        style={[styles.scrim, { backgroundColor: colors.overlay }]}
        onPress={() => setOpen(false)}
        accessibilityLabel={t('menu.close')}
        accessibilityRole="button"
      />
      <Animated.View
        style={[
          styles.panel,
          { paddingTop: insets.top + 8, paddingBottom: insets.bottom, transform: [{ translateX: x }] },
        ]}
        accessibilityViewIsModal
      >
        <Logo width={PANEL_WIDTH - 10} style={styles.logo} />
        <View style={styles.items}>
          {items.map((i) => (
            <Pressable
              key={i.label}
              onPress={() => go(i.href)}
              accessibilityRole="menuitem"
              style={({ pressed }) => [styles.item, pressed && styles.pressed]}
            >
              <Text variant="button" style={styles.itemText}>
                {i.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.footer}>
          <Pressable
            onPress={() => go('/profile')}
            accessibilityRole="button"
            accessibilityLabel={`${name ?? ''}. ${t('menu.profile')}`}
            style={styles.avatarRing}
          >
            <Avatar name={name} photo={avatarUrl(profile?.avatar_path)} size={70} />
          </Pressable>
          <View style={styles.account}>
            <Text variant="caption" numberOfLines={1}>
              {t('menu.changeAccount')}
            </Text>
            <Pressable onPress={() => logout(true)} accessibilityRole="button" hitSlop={8} style={styles.linkHit}>
              <Text variant="caption" color="info" style={styles.underline}>
                {t('menu.switchAccount')}
              </Text>
            </Pressable>
            <Pressable onPress={() => logout(false)} accessibilityRole="button" hitSlop={8} style={styles.linkHit}>
              <Text variant="caption" color="danger" style={styles.underline}>
                {t('menu.logout')}
              </Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </Modal>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    scrim: StyleSheet.absoluteFill,
    panel: {
      position: 'absolute',
      left: 0,
      top: 0,
      bottom: 0,
      width: PANEL_WIDTH,
      backgroundColor: t.colors.paper,
      borderWidth: 3,
      borderLeftWidth: 0,
      borderColor: t.colors.accent,
      borderTopRightRadius: t.radius.lg,
      borderBottomRightRadius: t.radius.lg,
      overflow: 'hidden',
      ...elevation,
    },
    logo: { alignSelf: 'center', height: 150, marginBottom: t.spacing.md },
    items: { gap: 23 },
    item: {
      minHeight: 60,
      backgroundColor: t.colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
      ...elevation,
    },
    itemText: {
      fontSize: 20,
      lineHeight: 26,
      textShadowColor: 'rgba(0, 0, 0, 0.25)',
      textShadowOffset: { width: 0, height: 4 },
      textShadowRadius: 4,
    },
    pressed: { opacity: 0.8 },
    footer: {
      marginTop: 'auto',
      minHeight: 108,
      backgroundColor: t.colors.surface,
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.spacing.md,
      paddingHorizontal: t.spacing.sm,
      borderBottomRightRadius: t.radius.lg,
    },
    avatarRing: {
      width: 78,
      height: 78,
      borderRadius: 39,
      borderWidth: 1.5,
      borderColor: t.colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.colors.paper,
    },
    account: { flex: 1, gap: 2 },
    linkHit: { minHeight: 28, justifyContent: 'center' },
    underline: { textDecorationLine: 'underline' },
  }),
);

/** ☰ button on the orange band that opens the side menu. */
export function MenuButton() {
  const t = useT();
  const setOpen = useSideMenu((s) => s.setOpen);
  return <BandButton icon="menu" label={t('menu.open')} onPress={() => setOpen(true)} />;
}

/** ↶ button on the orange band (Figma "return") — goes back, or home if there is nowhere to go back to. */
export function ReturnButton() {
  const t = useT();
  return (
    <BandButton
      icon="arrow-u-left-top"
      label={t('menu.returnBack')}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
    />
  );
}
