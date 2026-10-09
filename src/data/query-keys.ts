import type { ChangeSource, Parameter, TrendPeriod } from './types';

/** Central TanStack Query keys, so realtime events can invalidate precisely. */
export const qk = {
  profile: ['profile'] as const,
  houses: ['houses'] as const,
  nodes: ['nodes'] as const,
  thresholds: ['thresholds'] as const,
  actuators: (deviceId: string) => ['actuators', deviceId] as const,
  commands: (deviceId: string) => ['commands', deviceId] as const,
  alerts: ['alerts'] as const,
  alert: (id: number) => ['alert', id] as const,
  trends: (deviceIds: string[], parameter: Parameter, period: TrendPeriod) =>
    ['trends', [...deviceIds].sort().join(','), parameter, period] as const,
  events: (key: string) => ['events', key] as const,
  admin: {
    profiles: ['admin', 'profiles'] as const,
    devices: ['admin', 'devices'] as const,
    settings: ['admin', 'settings'] as const,
    history: (kind: string, key: string) => ['admin', 'history', kind, key] as const,
  },
};

/** Which cached queries a backend change makes stale. */
export const invalidationMap: Record<ChangeSource, readonly (readonly unknown[])[]> = {
  readings: [qk.nodes, ['trends'], ['admin', 'history']],
  alerts: [qk.alerts, ['alert'], ['events'], ['admin', 'history']],
  devices: [qk.nodes, qk.admin.devices],
  actuator_logs: [['actuators'], ['events'], ['admin', 'history']],
  actuator_commands: [['commands'], ['actuators']],
  device_events: [qk.nodes, ['events'], ['admin', 'history']],
};

/** Which cached queries a change in the phone's local copy makes stale (offline sync). */
export const localInvalidationMap: Record<string, readonly (readonly unknown[])[]> = {
  profiles: [qk.profile],
  poultry_houses: [qk.houses, qk.nodes],
  devices: [qk.nodes, qk.admin.devices],
  thresholds: [qk.thresholds],
  alert_settings: [qk.admin.settings],
  latest_node_status: [qk.nodes],
  latest_actuator_state: [['actuators']],
  dht22_readings: invalidationMap.readings,
  ammonia_readings: invalidationMap.readings,
  alerts: invalidationMap.alerts,
  actuator_logs: invalidationMap.actuator_logs,
  device_events: invalidationMap.device_events,
  actuator_commands: invalidationMap.actuator_commands,
  // queued changes were sent: their screens show the server's answer now
  outbox: [['commands'], qk.alerts, qk.profile, qk.houses, qk.thresholds, qk.admin.devices, qk.admin.settings],
};
