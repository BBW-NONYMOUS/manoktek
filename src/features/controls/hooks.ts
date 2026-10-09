import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/data';
import { qk } from '@/data/query-keys';
import type { ActuatorAction, ActuatorType } from '@/data/types';

import { hasPending } from './model';

export function useActuatorStates(deviceId: string | null) {
  return useQuery({
    queryKey: qk.actuators(deviceId ?? ''),
    queryFn: () => api.getActuatorStates(deviceId!),
    enabled: !!deviceId,
  });
}

export function useRecentCommands(deviceId: string | null) {
  return useQuery({
    queryKey: qk.commands(deviceId ?? ''),
    queryFn: () => api.getRecentCommands(deviceId!),
    enabled: !!deviceId,
    // Poll quickly only while a command is waiting for the device (Realtime also pushes updates).
    refetchInterval: (q) => (hasPending(q.state.data) ? 2000 : false),
  });
}

export function useSendCommand(deviceId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ actuator, action }: { actuator: ActuatorType; action: ActuatorAction }) =>
      api.sendCommand(deviceId!, actuator, action),
    onSuccess: (cmd) => {
      queryClient.setQueryData(qk.commands(cmd.device_id), (old: (typeof cmd)[] | undefined) => [cmd, ...(old ?? [])]);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.commands(deviceId ?? '') });
      void queryClient.invalidateQueries({ queryKey: qk.actuators(deviceId ?? '') });
    },
  });
}
