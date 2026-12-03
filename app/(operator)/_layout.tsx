import { Stack } from 'expo-router';

import { AlertPopupHost } from '@/features/alerts/AlertPopup';
import { BleAutoClaim, useBleAutoConnect } from '@/features/ble/useBle';
import { useStackHeaderOptions } from '@/features/navigation/headerOptions';
import { SideMenu } from '@/features/navigation/SideMenu';
import { useT } from '@/i18n';

/**
 * Operator screens. Figma screens draw their own orange band and are opened
 * from the ☰ side menu; the others use the orange stack header.
 */
export default function OperatorLayout() {
  const t = useT();
  const header = useStackHeaderOptions();
  useBleAutoConnect();
  return (
    <>
      <BleAutoClaim />
      <Stack screenOptions={header}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="analytics" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ headerShown: false }} />
        <Stack.Screen name="about" options={{ headerShown: false }} />
        <Stack.Screen name="help" options={{ headerShown: false }} />
        <Stack.Screen name="alerts" options={{ title: t('alerts.title') }} />
        <Stack.Screen name="alert/[id]" options={{ title: t('alerts.detail') }} />
        <Stack.Screen name="events" options={{ title: t('events.title') }} />
        <Stack.Screen name="profile" options={{ title: t('profile.title') }} />
        <Stack.Screen name="sync-issues" options={{ title: t('sync.title') }} />
        <Stack.Screen name="bluetooth" options={{ title: t('ble.title') }} />
      </Stack>
      <SideMenu />
      <AlertPopupHost />
    </>
  );
}
