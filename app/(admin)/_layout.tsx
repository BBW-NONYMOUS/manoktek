import { Stack } from 'expo-router';

import { useStackHeaderOptions } from '@/features/navigation/headerOptions';
import { useT } from '@/i18n';

/**
 * Administrator screens. Hidden from operators by the root guard — and,
 * more importantly, every write here is enforced server-side by RLS,
 * SECURITY DEFINER RPCs (is_admin()) and the admin-users Edge Function.
 */
export default function AdminLayout() {
  const t = useT();
  const header = useStackHeaderOptions();
  return (
    <Stack screenOptions={header}>
      <Stack.Screen name="admin" options={{ title: t('menu.admin') }} />
      <Stack.Screen name="users" options={{ title: t('more.users') }} />
      <Stack.Screen name="user-form" options={{ title: t('more.users'), presentation: 'modal' }} />
      <Stack.Screen name="devices" options={{ title: t('more.devices') }} />
      <Stack.Screen name="house-form" options={{ title: t('more.devices'), presentation: 'modal' }} />
      <Stack.Screen name="device-form" options={{ title: t('more.devices'), presentation: 'modal' }} />
      <Stack.Screen name="thresholds" options={{ title: t('more.thresholds') }} />
      <Stack.Screen name="calibration" options={{ title: t('more.calibration') }} />
      <Stack.Screen name="alert-settings" options={{ title: t('more.alertSettings') }} />
      <Stack.Screen name="logs" options={{ title: t('more.systemHistory') }} />
    </Stack>
  );
}
