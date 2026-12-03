/**
 * Supabase database types for the `public` schema.
 *
 * Written to match `supabase/migrations`. Regenerate from a running database
 * with:  npx supabase gen types typescript --local > src/lib/database.types.ts
 * (the generated file is a drop-in replacement for this one).
 */

import type { SensorSample } from '@/features/ble/samples';

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Enums = {
  user_role: 'admin' | 'operator';
  house_classification: 'backyard' | 'small' | 'medium';
  node_location: 'center' | 'front' | 'middle' | 'rear';
  device_status: 'online' | 'offline';
  validation_status: 'valid' | 'invalid' | 'incomplete';
  parameter_type: 'temperature' | 'humidity' | 'ammonia';
  risk_level: 'low' | 'moderate' | 'high';
  alert_type: 'health' | 'device' | 'conflict' | 'actuator';
  alert_status: 'unread' | 'acknowledged';
  actuator_type: 'exhaust_fan' | 'heat_lamp' | 'led_light';
  actuator_action: 'on' | 'off';
  trigger_source: 'automatic' | 'manual';
  command_status: 'pending' | 'executed' | 'failed' | 'expired';
  device_event_type:
    | 'boot'
    | 'disconnected'
    | 'reconnected'
    | 'sensor_fault'
    | 'sensor_recovered'
    | 'sync_completed'
    | 'sync_failed'
    | 'data_gap';
};

/** Build Insert/Update shapes: `Required` keys must be given on insert, the rest are optional. */
type Table<Row, Required extends keyof Row, Rel extends unknown[] = []> = {
  Row: Row;
  Insert: Pick<Row, Required> & Partial<Omit<Row, Required>>;
  Update: Partial<Row>;
  Relationships: Rel;
};

type Rel<FK extends string, Cols extends string, Ref extends string, RefCols extends string> = {
  foreignKeyName: FK;
  columns: [Cols];
  isOneToOne: false;
  referencedRelation: Ref;
  referencedColumns: [RefCols];
};

export type ProfileRow = {
  id: string;
  username: string;
  full_name: string | null;
  email: string;
  contact_number: string | null;
  role: Enums['user_role'];
  is_active: boolean;
  notify_moderate: boolean;
  notify_device: boolean;
  language: string;
  /** Object path in the `avatars` Storage bucket; set via set_my_avatar() */
  avatar_path: string | null;
  created_at: string;
  updated_at: string;
};

export type HouseRow = {
  id: string;
  name: string;
  classification: Enums['house_classification'];
  length_m: number;
  width_m: number;
  floor_area_m2: number;
  chick_count: number;
  location: string | null;
  created_at: string;
  updated_at: string;
};

export type DeviceRow = {
  id: string;
  device_name: string;
  house_id: string;
  assigned_user_id: string | null;
  node_location: Enums['node_location'];
  status: Enums['device_status'];
  last_seen: string | null;
  firmware_version: string | null;
  temp_offset: number;
  humidity_offset: number;
  mq137_r0: number;
  mq137_curve_a: number;
  mq137_curve_b: number;
  calibration_notes: string | null;
  calibrated_at: string | null;
  calibrated_by: string | null;
  /** Serial key id printed on the node (e.g. MANOKTEK-ESP32-001), checked over Bluetooth. */
  serial_id: string | null;
  created_at: string;
  /** Changes only when an admin-editable column changes (not on heartbeats). */
  config_updated_at: string;
};

export type Dht22Row = {
  id: number;
  device_id: string;
  temperature: number | null;
  humidity: number | null;
  validation_status: Enums['validation_status'];
  valid_samples: number | null;
  recorded_at: string;
  received_at: string;
};

export type AmmoniaRow = {
  id: number;
  device_id: string;
  ammonia_ppm: number | null;
  below_detection: boolean;
  validation_status: Enums['validation_status'];
  valid_samples: number | null;
  recorded_at: string;
  received_at: string;
};

export type ThresholdRow = {
  id: number;
  parameter: Enums['parameter_type'];
  risk_level: Enums['risk_level'];
  min_value: number | null;
  max_value: number | null;
  updated_at: string;
  updated_by: string | null;
};

export type AlertRow = {
  id: number;
  device_id: string;
  user_id: string | null;
  dht_reading_id: number | null;
  ammonia_reading_id: number | null;
  parameter: Enums['parameter_type'] | null;
  risk_level: Enums['risk_level'];
  alert_type: Enums['alert_type'];
  is_critical: boolean;
  observed_value: number | null;
  message: string;
  status: Enums['alert_status'];
  device_ref: string | null;
  pushed_at: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ActuatorCommandRow = {
  id: number;
  device_id: string;
  actuator_type: Enums['actuator_type'];
  action: Enums['actuator_action'];
  requested_by: string;
  status: Enums['command_status'];
  override_until: string | null;
  error_message: string | null;
  created_at: string;
  expires_at: string;
  executed_at: string | null;
  updated_at: string;
  client_id: string | null;
  client_queued_at: string | null;
};

export type ActuatorLogRow = {
  id: number;
  device_id: string;
  actuator_type: Enums['actuator_type'];
  action: Enums['actuator_action'];
  trigger_source: Enums['trigger_source'];
  user_id: string | null;
  command_id: number | null;
  reason: string | null;
  executed_at: string;
  updated_at: string;
};

export type AlertSettingsRow = {
  id: number;
  notification_interval_minutes: number;
  standard_confirm_records: number;
  critical_confirm_readings: number;
  critical_window_seconds: number;
  push_moderate: boolean;
  offline_timeout_minutes: number;
  command_timeout_seconds: number;
  manual_override_minutes: number;
  min_run_minutes: number;
  temp_hysteresis: number;
  humidity_hysteresis: number;
  ammonia_hysteresis: number;
  offline_command_max_minutes: number;
  updated_at: string;
  updated_by: string | null;
};

export type PushTokenRow = {
  id: number;
  user_id: string;
  expo_push_token: string;
  platform: string;
  /** This phone's Settings › Mute Alarm: pushes use the silent channels */
  muted: boolean;
  updated_at: string;
};

export type DeviceEventRow = {
  id: number;
  device_id: string;
  event_type: Enums['device_event_type'];
  details: string | null;
  started_at: string;
  ended_at: string | null;
  device_ref: string | null;
  created_at: string;
  updated_at: string;
};

export type LatestNodeStatusRow = {
  device_id: string;
  device_name: string;
  house_id: string;
  house_name: string;
  node_location: Enums['node_location'];
  status: Enums['device_status'];
  last_seen: string | null;
  assigned_user_id: string | null;
  temperature: number | null;
  humidity: number | null;
  dht_recorded_at: string | null;
  ammonia_ppm: number | null;
  ammonia_below_detection: boolean;
  ammonia_recorded_at: string | null;
  temperature_risk: Enums['risk_level'] | null;
  humidity_risk: Enums['risk_level'] | null;
  ammonia_risk: Enums['risk_level'] | null;
  overall_risk: Enums['risk_level'] | null;
  dht_latest_status: Enums['validation_status'] | null;
  ammonia_latest_status: Enums['validation_status'] | null;
  last_event_type: Enums['device_event_type'] | null;
  last_event_at: string | null;
};

export type LatestActuatorStateRow = {
  device_id: string;
  actuator_type: Enums['actuator_type'];
  action: Enums['actuator_action'];
  trigger_source: Enums['trigger_source'];
  user_id: string | null;
  reason: string | null;
  executed_at: string;
};

export type TrendRow = {
  bucket_start: string;
  min_value: number | null;
  avg_value: number | null;
  max_value: number | null;
  sample_count: number;
};

type DeviceFk = Rel<string, 'device_id', 'devices', 'id'>;

export type Database = {
  public: {
    Tables: {
      profiles: Table<ProfileRow, 'id' | 'username' | 'email'>;
      poultry_houses: Table<HouseRow, 'name' | 'classification' | 'length_m' | 'width_m'>;
      devices: Table<
        DeviceRow,
        'device_name' | 'house_id',
        [Rel<'devices_house_id_fkey', 'house_id', 'poultry_houses', 'id'>]
      >;
      dht22_readings: Table<Dht22Row, 'device_id' | 'validation_status' | 'recorded_at', [DeviceFk]>;
      ammonia_readings: Table<AmmoniaRow, 'device_id' | 'validation_status' | 'recorded_at', [DeviceFk]>;
      sensor_samples: Table<SensorSample & { id: number; device_id: string; received_at: string },
        'device_id' | 'recorded_at', [DeviceFk]>;
      thresholds: Table<ThresholdRow, 'parameter' | 'risk_level'>;
      alerts: Table<
        AlertRow,
        'device_id' | 'risk_level' | 'alert_type' | 'message',
        [Rel<'alerts_device_id_fkey', 'device_id', 'devices', 'id'>]
      >;
      actuator_commands: Table<ActuatorCommandRow, 'device_id' | 'actuator_type' | 'action', [DeviceFk]>;
      actuator_logs: Table<
        ActuatorLogRow,
        'device_id' | 'actuator_type' | 'action' | 'trigger_source' | 'executed_at',
        [Rel<'actuator_logs_device_id_fkey', 'device_id', 'devices', 'id'>]
      >;
      alert_settings: Table<AlertSettingsRow, never>;
      push_tokens: Table<PushTokenRow, 'user_id' | 'expo_push_token' | 'platform'>;
      device_events: Table<
        DeviceEventRow,
        'device_id' | 'event_type',
        [Rel<'device_events_device_id_fkey', 'device_id', 'devices', 'id'>]
      >;
    };
    Views: {
      latest_node_status: { Row: LatestNodeStatusRow; Relationships: [] };
      latest_actuator_state: { Row: LatestActuatorStateRow; Relationships: [] };
    };
    Functions: {
      get_trends: {
        Args: {
          p_device_ids: string[];
          p_parameter: Enums['parameter_type'];
          p_period: string;
          p_end?: string;
        };
        Returns: TrendRow[];
      };
      replace_thresholds: {
        Args: { p_parameter: Enums['parameter_type']; p_bands: Json; p_expected_updated_at?: string | null };
        Returns: ThresholdRow[];
      };
      rotate_device_key: { Args: { p_device_id: string }; Returns: string };
      set_my_avatar: { Args: { p_path: string | null }; Returns: ProfileRow };
      ingest_ble_readings: { Args: { p_device_id: string; p_records: Json }; Returns: number };
      ingest_ble_samples: { Args: { p_device_id: string; p_samples: Json }; Returns: number };
      ble_heartbeat: { Args: { p_device_id: string }; Returns: undefined };
      claim_ble_node: { Args: { p_serial: string }; Returns: string };
      register_push_token: { Args: { p_token: string; p_platform: string; p_muted?: boolean }; Returns: undefined };
      classify_value: {
        Args: { p_parameter: Enums['parameter_type']; p_value: number };
        Returns: Enums['risk_level'];
      };
      is_admin: { Args: Record<string, never>; Returns: boolean };
    };
    Enums: Enums;
    CompositeTypes: Record<string, never>;
  };
};

export type DbEnums = Enums;
