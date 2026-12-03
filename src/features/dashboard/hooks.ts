import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { api } from '@/data';
import { qk } from '@/data/query-keys';
import { DEFAULT_THRESHOLDS, riskScore, upgradeLegacyAmmoniaThresholds, type RiskLevel } from '@/shared/risk';
import { useSelection } from '@/store/selection';

import { sortNodes, summarizeHouse, toNodeView, type NodeView } from './model';

export function useHouses() {
  return useQuery({ queryKey: qk.houses, queryFn: () => api.getHouses(), staleTime: 5 * 60_000 });
}

export function useNodeStatuses() {
  // Realtime keeps this fresh; the interval is a safety net if the socket is down.
  return useQuery({ queryKey: qk.nodes, queryFn: () => api.getNodeStatuses(), refetchInterval: 60_000 });
}

export function useThresholds() {
  return useQuery({
    queryKey: qk.thresholds,
    queryFn: () => api.getThresholds(),
    select: upgradeLegacyAmmoniaThresholds,
    staleTime: 5 * 60_000,
  });
}

/**
 * Everything the Home/Controls/History screens need about the selected house:
 * its nodes (classified with the DB thresholds), the house-level risk, and the
 * selected node (or "all").
 */
export function useHouseView(now: number) {
  const houses = useHouses();
  const nodes = useNodeStatuses();
  const thresholds = useThresholds();
  const { houseId, nodeId, selectHouse, selectNode } = useSelection();
  // An empty list (nothing synced yet) would classify every reading as High: use the built-in ranges.
  const bands = thresholds.data && (thresholds.data.length ? thresholds.data : DEFAULT_THRESHOLDS);

  const houseList = useMemo(() => houses.data ?? [], [houses.data]);

  // Per-house risk for the house switcher
  const houseLevels = useMemo(() => {
    const map = new Map<string, RiskLevel | null>();
    if (!bands) return map;
    for (const h of houseList) {
      const v = (nodes.data ?? []).filter((n) => n.house_id === h.id).map((n) => toNodeView(n, bands, now));
      map.set(h.id, summarizeHouse(v).level);
    }
    return map;
  }, [houseList, nodes.data, bands, now]);

  // No saved choice yet → open the house that needs attention most.
  const worstHouse = useMemo(() => {
    let best: (typeof houseList)[number] | null = null;
    for (const h of houseList) {
      const level = houseLevels.get(h.id);
      if (!best || (level && riskScore(level) > riskScore(houseLevels.get(best.id) ?? 'low'))) best = h;
    }
    return best;
  }, [houseList, houseLevels]);
  const house = houseList.find((h) => h.id === houseId) ?? worstHouse;

  // Keep the persisted selection valid (house removed / first launch).
  useEffect(() => {
    if (house && house.id !== houseId && nodes.data) selectHouse(house.id);
  }, [house, houseId, selectHouse, nodes.data]);

  const views: NodeView[] = useMemo(() => {
    if (!house || !bands) return [];
    return sortNodes(
      (nodes.data ?? []).filter((n) => n.house_id === house.id).map((n) => toNodeView(n, bands, now)),
    );
  }, [house, nodes.data, bands, now]);

  const summary = useMemo(() => summarizeHouse(views), [views]);
  const selected = nodeId === 'all' ? null : (views.find((v) => v.node.device_id === nodeId) ?? null);

  useEffect(() => {
    if (nodeId !== 'all' && views.length > 0 && !selected) selectNode('all');
  }, [nodeId, views.length, selected, selectNode]);

  return {
    houses: houseList,
    house,
    houseLevels,
    views,
    summary,
    selected,
    nodeId: selected ? selected.node.device_id : 'all',
    selectHouse,
    selectNode,
    thresholds: bands ?? [],
    isLoading: houses.isPending || nodes.isPending || thresholds.isPending,
    error: houses.error ?? nodes.error ?? thresholds.error,
    isRefetching: nodes.isRefetching,
    dataUpdatedAt: nodes.dataUpdatedAt,
    refetch: async () => {
      await Promise.all([houses.refetch(), nodes.refetch(), thresholds.refetch()]);
    },
  };
}
