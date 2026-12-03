import { Stack } from 'expo-router';

import { useTheme } from '@/theme';

/**
 * Signed-out flow (Figma): Info 1–3 → Get Started → Login ⇄ Sign Up.
 * Onboarding is listed first so a fresh install starts there; once seen it
 * redirects straight to Login.
 */
export default function AuthLayout() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="onboarding" />
      <Stack.Screen name="welcome" options={{ animation: 'fade' }} />
      <Stack.Screen name="login" />
      <Stack.Screen name="sign-up" />
      <Stack.Screen name="verify-email" />
      <Stack.Screen name="forgot-password" />
    </Stack>
  );
}
