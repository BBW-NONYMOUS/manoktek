import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { api, type AlertWithNode } from '@/data';
import { qk } from '@/data/query-keys';
import { useAuth } from '@/features/auth/AuthProvider';

import { getLocalAlert, isLocalAlertId, useLocalAlertStore } from './local-alerts';

const PAGE = 30;

export function useAlertPages() {
  return useInfiniteQuery({
    queryKey: [...qk.alerts, 'infinite'],
    queryFn: ({ pageParam }) => api.getAlerts({ limit: PAGE, before: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: AlertWithNode[]) => (last.length === PAGE ? last[last.length - 1].created_at : null),
  });
}

/** Alerts of a sensor connected directly over Bluetooth, saved on this phone (newest first). */
export function useLocalAlerts(): AlertWithNode[] {
  const { session } = useAuth();
  const userId = session?.userId ?? null;
  const all = useLocalAlertStore((s) => s.alerts);
  return useMemo(() => (userId ? all.filter((a) => a.user_id === userId) : []), [all, userId]);
}

export function useAlert(id: number) {
  const { session } = useAuth();
  const userId = session?.userId ?? null;
  return useQuery({
    queryKey: qk.alert(id),
    queryFn: async () => (isLocalAlertId(id) ? getLocalAlert(id, userId) : api.getAlert(id)),
    enabled: Number.isFinite(id) && id !== 0,
  });
}

/** Acknowledge with an optimistic update so the button responds instantly. */
export function useAcknowledge() {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  return useMutation({
    mutationFn: async (id: number) => {
      if (isLocalAlertId(id)) useLocalAlertStore.getState().acknowledge(id, session?.userId ?? null);
      else await api.acknowledgeAlert(id);
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: qk.alerts });
      const mark = (a: AlertWithNode) => (a.id === id ? { ...a, status: 'acknowledged' as const } : a);
      queryClient.setQueriesData<{ pages: AlertWithNode[][]; pageParams: unknown[] }>(
        { queryKey: [...qk.alerts, 'infinite'] },
        (old) => (old ? { ...old, pages: old.pages.map((p) => p.map(mark)) } : old),
      );
      queryClient.setQueriesData<AlertWithNode[]>({ queryKey: [...qk.alerts, 'list'] }, (old) => old?.map(mark));
      queryClient.setQueryData<AlertWithNode | null>(qk.alert(id), (old) => (old ? mark(old) : old));
    },
    onSettled: (_d, _e, id) => {
      void queryClient.invalidateQueries({ queryKey: qk.alerts });
      void queryClient.invalidateQueries({ queryKey: qk.alert(id) });
    },
  });
}
