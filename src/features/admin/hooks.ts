import { useQuery } from '@tanstack/react-query';

import { api } from '@/data';
import { qk } from '@/data/query-keys';

export function useProfiles() {
  return useQuery({ queryKey: qk.admin.profiles, queryFn: () => api.listProfiles() });
}

export function useAllDevices() {
  return useQuery({ queryKey: qk.admin.devices, queryFn: () => api.listDevices() });
}

export function useAlertSettings() {
  return useQuery({ queryKey: qk.admin.settings, queryFn: () => api.getAlertSettings() });
}
