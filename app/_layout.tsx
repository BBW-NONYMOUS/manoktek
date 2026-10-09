import { Inter_300Light_Italic } from '@expo-google-fonts/inter/300Light_Italic';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { Inter_700Bold_Italic } from '@expo-google-fonts/inter/700Bold_Italic';
import { Inter_800ExtraBold } from '@expo-google-fonts/inter/800ExtraBold';
import { OpenSans_300Light } from '@expo-google-fonts/open-sans/300Light';
import { OpenSans_400Regular } from '@expo-google-fonts/open-sans/400Regular';
import { OpenSans_700Bold } from '@expo-google-fonts/open-sans/700Bold';
import { OpenSans_700Bold_Italic } from '@expo-google-fonts/open-sans/700Bold_Italic';
import { RobotoSlab_600SemiBold } from '@expo-google-fonts/roboto-slab/600SemiBold';
import { RobotoSlab_700Bold } from '@expo-google-fonts/roboto-slab/700Bold';
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider as NavThemeProvider,
  type Theme as NavTheme,
} from 'expo-router/react-navigation';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ErrorBoundary } from '@/components';
import { AuthProvider, useAuth } from '@/features/auth/AuthProvider';
import { registerForPush, setupNotificationChannels, useNotificationDeepLinks } from '@/features/notifications/push';
import { useStackHeaderOptions } from '@/features/navigation/headerOptions';
import { useOfflineSync } from '@/hooks/useOfflineSync';
import { useRealtimeSync } from '@/hooks/useRealtimeSync';
import { persistOptions, queryClient } from '@/lib/query';
import { usePreferencesHydrated } from '@/store/preferences';
import { ThemeProvider, useTheme } from '@/theme';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      {/* Queries wait for the saved cache to load, so the splash covers the restore. */}
      <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
        <ThemeProvider>
          <AuthProvider>
            <RootNavigator />
          </AuthProvider>
        </ThemeProvider>
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  );
}

function RootNavigator() {
  const { status, isAdmin, session } = useAuth();
  const theme = useTheme();
  const headerOptions = useStackHeaderOptions();
  const hydrated = usePreferencesHydrated();
  // Figma typefaces: Roboto Slab (headers), Open Sans (sub-headers), Inter (UI).
  const [fontsLoaded, fontError] = useFonts({
    Inter_300Light_Italic,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_700Bold_Italic,
    Inter_800ExtraBold,
    OpenSans_300Light,
    OpenSans_400Regular,
    OpenSans_700Bold,
    OpenSans_700Bold_Italic,
    RobotoSlab_600SemiBold,
    RobotoSlab_700Bold,
  });
  // A font that fails to load falls back to the system font rather than blocking the app.
  const ready = status !== 'loading' && hydrated && (fontsLoaded || !!fontError);
  const signedIn = status === 'signedIn';

  useRealtimeSync(signedIn);
  useOfflineSync(session?.userId ?? null);
  useNotificationDeepLinks(signedIn);

  useEffect(() => {
    void setupNotificationChannels();
  }, []);

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  // Register (or refresh) the push token after login and on every app start.
  useEffect(() => {
    if (signedIn) void registerForPush();
  }, [signedIn, session?.userId]);

  const navTheme = useMemo<NavTheme>(() => {
    const base = theme.scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: theme.colors.primary,
        background: theme.colors.background,
        card: theme.colors.brand,
        text: theme.colors.text,
        border: theme.colors.border,
        notification: theme.colors.risk.high.solid,
      },
    };
  }, [theme]);

  if (!ready) return null; // splash screen stays visible

  return (
    <NavThemeProvider value={navTheme}>
      <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
      <ErrorBoundary>
        <Stack screenOptions={headerOptions}>
          {/* Role-based routing: the server enforces the same rules via RLS. */}
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="(auth)" options={{ headerShown: false }} />
          </Stack.Protected>
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(operator)" options={{ headerShown: false }} />
          </Stack.Protected>
          <Stack.Protected guard={signedIn && isAdmin}>
            <Stack.Screen name="(admin)" options={{ headerShown: false }} />
          </Stack.Protected>
        </Stack>
      </ErrorBoundary>
    </NavThemeProvider>
  );
}
