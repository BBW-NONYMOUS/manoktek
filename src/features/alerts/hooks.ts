import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api, type AlertWithNode } from '@/data';
import { qk } from '@/data/query-keys';

const PAGE = 30;

export function useAlertPages() {
  return useInfiniteQuery({
    queryKey: [...qk.alerts, 'infinite'],
    queryFn: ({ pageParam }) => api.getAlerts({ limit: PAGE, before: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: AlertWithNode[]) => (last.length === PAGE ? last[last.length - 1].created_at : null),
  });
}

export function useAlert(id: number) {
  return useQuery({ queryKey: qk.alert(id), queryFn: () => api.getAlert(id), enabled: Number.isFinite(id) });
}

/** Acknowledge with an optimistic update so the button responds instantly. */
export function useAcknowledge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.acknowledgeAlert(id),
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
