import type { ActuatorType, DeviceEventType } from '@/data/types';
import type { Parameter, RiskLevel } from '@/shared/risk';

import type { IconName } from './Icon';

/**
 * Risk is never shown by color alone: each level has its own icon shape.
 * Shapes follow the Figma alert cards (policy alert · bell alert · alert remove).
 */
export const RISK_ICON: Record<RiskLevel | 'unknown', IconName> = {
  low: 'shield-search',
  moderate: 'bell-alert-outline',
  high: 'alert-remove',
  unknown: 'help-circle-outline',
};

/** Figma: fa6 temperature-low, mdi water, mingcute fan (ammonia / air quality). */
export const PARAM_ICON: Record<Parameter, IconName> = {
  temperature: 'thermometer-low',
  humidity: 'water',
  ammonia: 'fan',
};

export const ACTUATOR_ICON: Record<ActuatorType, IconName> = {
  exhaust_fan: 'fan',
  heat_lamp: 'heat-wave',
  led_light: 'lightbulb-on-outline',
};

export const EVENT_ICON: Record<DeviceEventType, IconName> = {
  boot: 'restart',
  disconnected: 'wifi-off',
  reconnected: 'wifi',
  sensor_fault: 'alert-circle-outline',
  sensor_recovered: 'check-circle-outline',
  sync_completed: 'cloud-check-outline',
  sync_failed: 'cloud-alert',
  data_gap: 'chart-line-variant',
};
