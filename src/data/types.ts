/**
 * App-facing domain types. They are the database row types (so Supabase data
 * flows through unchanged), plus a few joined/derived shapes used by screens.
 */
import type {
  ActuatorCommandRow,
  ActuatorLogRow,
  AlertRow,
  AlertSettingsRow,
  AmmoniaRow,
  DbEnums,
  DeviceEventRow,
  DeviceRow,
  Dht22Row,
  HouseRow,
  LatestActuatorStateRow,
  LatestNodeStatusRow,
  ProfileRow,
  TrendRow,
} from '@/lib/database.types';
import type { Parameter, ThresholdBand } from '@/shared/risk';

export type Role = DbEnums['user_role'];
export type NodeLocation = DbEnums['node_location'];
export type ActuatorType = DbEnums['actuator_type'];
export type ActuatorAction = DbEnums['actuator_action'];
export type AlertType = DbEnums['alert_type'];
export type DeviceEventType = DbEnums['device_event_type'];
export type HouseClassification = DbEnums['house_classification'];
export type ValidationStatus = DbEnums['validation_status'];
export type TrendPeriod = 'day' | 'week' | 'month' | 'year';

export type Profile = ProfileRow;
export type House = HouseRow;
export type Device = DeviceRow;
export type NodeStatus = Omit<
  LatestNodeStatusRow,
  'temperature_risk' | 'humidity_risk' | 'ammonia_risk' | 'overall_risk'
>;
export type ActuatorState = LatestActuatorStateRow;
export type ActuatorCommand = ActuatorCommandRow;
export type ActuatorLog = ActuatorLogRow;
export type AlertSettings = AlertSettingsRow;
export type DeviceEvent = DeviceEventRow;
export type TrendPoint = TrendRow;
export type DhtReading = Dht22Row;
export type AmmoniaReading = AmmoniaRow;
export type { ThresholdBand, Parameter };

/** Alert with the node/house it came from (for "Rear section" labels). */
export interface AlertWithNode extends AlertRow {
  node_location: NodeLocation | null;
  device_name: string | null;
  house_name: string | null;
}

/** One row in the operator Event log / admin System history. */
export type EventLogItem =
  | { kind: 'alert'; id: string; at: string; deviceId: string; alert: AlertRow }
  | { kind: 'actuator'; id: string; at: string; deviceId: string; log: ActuatorLog }
  | { kind: 'device'; id: string; at: string; deviceId: string; event: DeviceEvent };

/** Raw transmission record for device-health views (includes invalid/incomplete). */
export interface TransmissionRecord {
  device_id: string;
  recorded_at: string;
  received_at: string;
  temperature: number | null;
  humidity: number | null;
  dht_status: ValidationStatus;
  ammonia_ppm: number | null;
  below_detection: boolean;
  ammonia_status: ValidationStatus;
}

export interface CalibrationInput {
  temp_offset: number;
  humidity_offset: number;
  mq137_r0: number;
  mq137_curve_a: number;
  mq137_curve_b: number;
  calibration_notes: string | null;
}

export interface HouseInput {
  id?: string;
  name: string;
  classification: HouseClassification;
  length_m: number;
  width_m: number;
  chick_count: number;
  location: string | null;
}

export interface DeviceInput {
  id?: string;
  device_name: string;
  house_id: string;
  node_location: NodeLocation;
  assigned_user_id: string | null;
  /** Serial key id printed on the node, e.g. MANOKTEK-ESP32-001 */
  serial_id?: string | null;
}

export interface CreateUserInput {
  email: string;
  password: string;
  username: string;
  full_name: string | null;
  contact_number: string | null;
  role: Role;
}

export interface UpdateUserInput {
  user_id: string;
  username?: string;
  full_name?: string | null;
  contact_number?: string | null;
  role?: Role;
}

export type ProfilePrefs = Pick<
  Profile,
  'full_name' | 'contact_number' | 'notify_moderate' | 'notify_device' | 'language'
>;

export interface HistoryFilter {
  deviceIds: string[];
  since: string;
  until?: string;
}

/** Tables the realtime layer reports changes for (used to invalidate queries). */
export type ChangeSource = 'readings' | 'alerts' | 'devices' | 'actuator_logs' | 'actuator_commands' | 'device_events';
