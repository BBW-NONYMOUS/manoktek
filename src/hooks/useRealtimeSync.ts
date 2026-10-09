import NetInfo from '@react-native-community/netinfo';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { api } from '@/data';
import { invalidationMap } from '@/data/query-keys';
import { useConnection } from '@/store/connection';

/**
 * While signed in: listen to Supabase Realtime and invalidate the affected
 * queries, so readings, alerts, device status and actuator state update live.
 * Bursts (e.g. an offline queue replay of 50 records) are coalesced into one
 * refetch per source every 500 ms.
 */
export function useRealtimeSync(enabled: boolean) {
  const queryClient = useQueryClient();
  const setRealtime = useConnection((s) => s.setRealtime);
  const setOnline = useConnection((s) => s.setOnline);

  useEffect(() => {
    return NetInfo.addEventListener((s) => setOnline(s.isConnected !== false && s.isInternetReachable !== false));
  }, [setOnline]);

  useEffect(() => {
    if (!enabled) return;
    const pending = new Set<keyof typeof invalidationMap>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let wasDisconnected = false;

    const flush = () => {
      timer = null;
      for (const source of pending) {
        for (const queryKey of invalidationMap[source]) {
          void queryClient.invalidateQueries({ queryKey: [...queryKey] });
        }
      }
      pending.clear();
    };

    const unsubscribe = api.subscribe(
      (source) => {
        pending.add(source);
        if (!timer) timer = setTimeout(flush, 500);
      },
      (connected) => {
        setRealtime(connected);
        // After a RE-connect, anything may have changed while we were away.
        if (connected && wasDisconnected) void queryClient.invalidateQueries();
        wasDisconnected = !connected;
      },
    );

    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [enabled, queryClient, setRealtime]);
}
