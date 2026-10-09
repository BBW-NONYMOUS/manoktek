import NetInfo from '@react-native-community/netinfo';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { localInvalidationMap } from '@/data/query-keys';
import { offlineSupported, syncEngine } from '@/offline';

const SYNC_INTERVAL_MS = 60_000;

/**
 * While signed in on Android/iOS: keep the local copy in sync with Supabase —
 * on sign-in, when the internet comes back, when the app returns to the
 * foreground and every minute — and refresh the screens whose data changed.
 */
export function useOfflineSync(userId: string | null) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!offlineSupported || !userId) return;
    syncEngine.start(userId).catch(() => undefined); // retried on the next sign-in or app start

    const offChange = syncEngine.onChange((tables) => {
      for (const tbl of tables) {
        for (const queryKey of localInvalidationMap[tbl] ?? []) {
          void queryClient.invalidateQueries({ queryKey: [...queryKey] });
        }
      }
    });

    let wasOnline = true;
    const offNet = NetInfo.addEventListener((s) => {
      const online = s.isConnected !== false && s.isInternetReachable !== false;
      if (online && !wasOnline) void syncEngine.wake();
      wasOnline = online;
    });

    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncEngine.sync();
    });

    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void syncEngine.sync();
    }, SYNC_INTERVAL_MS);

    return () => {
      offChange();
      offNet();
      appState.remove();
      clearInterval(timer);
    };
  }, [userId, queryClient]);
}
