import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { focusManager, onlineManager, QueryClient, type Query } from '@tanstack/react-query';
import type { PersistQueryClientOptions } from '@tanstack/react-query-persist-client';
import Constants from 'expo-constants';
import { AppState, Platform } from 'react-native';

import { ApiError } from '@/data/api';

const CACHE_MAX_AGE = 24 * 60 * 60_000;

/**
 * Server-state cache.
 * - `offlineFirst`: cached data is shown immediately (with its timestamp) even
 *   when the phone is offline, instead of a blank screen.
 * - Retries back off exponentially (1 s, 2 s, 4 s … max 30 s), except for
 *   permission errors which will not fix themselves.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: 'offlineFirst',
      staleTime: 30_000,
      gcTime: CACHE_MAX_AGE,
      retry: (count, error) => !(error instanceof ApiError && error.code === '42501') && count < 3,
      retryDelay: (attempt) => Math.min(30_000, 1000 * 2 ** attempt),
    },
    mutations: { networkMode: 'offlineFirst', retry: 0 },
  },
});

/**
 * Web only: on-disk copy of the cache, so the last readings, alerts and events
 * still show after the page is reopened without internet. (Android/iOS keep a
 * full local SQLite copy instead — see src/offline — so nothing is saved here.)
 * Login tokens stay in SecureStore; this only holds what the screens displayed.
 * Not saved: admin lists (other users' details) and in-flight command state,
 * which is meaningless after a restart. Alert settings are kept (the controls
 * screen reads the manual-override duration from them).
 */
const persistable = ([root, sub]: readonly unknown[]) =>
  Platform.OS === 'web' && root !== 'commands' && (root !== 'admin' || sub === 'settings');

export const persistOptions: Omit<PersistQueryClientOptions, 'queryClient'> = {
  persister: createAsyncStoragePersister({ storage: AsyncStorage, key: 'manoktek.query-cache', throttleTime: 2000 }),
  maxAge: CACHE_MAX_AGE,
  // A new app version may change data shapes — start from a clean cache.
  buster: Constants.expoConfig?.version ?? '',
  dehydrateOptions: {
    shouldDehydrateQuery: (query: Query) =>
      query.state.status === 'success' && persistable(query.queryKey),
    // Never replay a fan/lamp command typed hours ago after a restart.
    shouldDehydrateMutation: () => false,
  },
};

/** Forget the saved cache (sign-out), so the next account never sees it. */
export async function clearPersistedCache(): Promise<void> {
  await persistOptions.persister.removeClient();
}

// Refetch when the app returns to the foreground.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
}

// Pause/resume queries with the phone's connectivity.
onlineManager.setEventListener((setOnline) =>
  NetInfo.addEventListener((s) => setOnline(s.isConnected !== false && s.isInternetReachable !== false)),
);
