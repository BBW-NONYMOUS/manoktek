import type { ReadingRecord } from '@/shared/risk';
import type { SensorSample } from '@/features/ble/samples';

import type {
  ActuatorAction,
  ActuatorCommand,
  ActuatorLog,
  ActuatorState,
  ActuatorType,
  AlertSettings,
  AlertWithNode,
  CalibrationInput,
  ChangeSource,
  CreateUserInput,
  Device,
  DeviceEvent,
  DeviceInput,
  EventLogItem,
  HistoryFilter,
  House,
  HouseInput,
  NodeStatus,
  Parameter,
  Profile,
  ProfilePrefs,
  ThresholdBand,
  TransmissionRecord,
  TrendPeriod,
  TrendPoint,
  UpdateUserInput,
} from './types';

export interface SignUpInput {
  username: string;
  email: string;
  contact_number: string | null;
  password: string;
}

export interface AuthSession {
  userId: string;
  email: string;
}

/**
 * Everything the screens need from the RLS-protected Supabase backend.
 *
 * Keeping screens behind this interface also keeps business logic out of UI
 * components and makes hooks easy to test.
 */
export interface ManokApi {
  // ---- auth --------------------------------------------------------------
  getSession(): Promise<AuthSession | null>;
  onAuthChange(cb: (session: AuthSession | null) => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  /** Sign in with the ID token from Google's account picker (new emails become Operators). */
  signInWithGoogle(idToken: string): Promise<void>;
  /** Self-registration (email + password). New accounts are always Operators. */
  signUp(input: SignUpInput): Promise<void>;
  /** Confirm a new account with the code from its signup email; signs the user in. */
  verifySignupCode(email: string, code: string): Promise<void>;
  resendSignupConfirmation(email: string): Promise<void>;
  signOut(): Promise<void>;
  sendPasswordResetCode(email: string): Promise<void>;
  resetPasswordWithCode(email: string, code: string, newPassword: string): Promise<void>;
  getMyProfile(): Promise<Profile>;
  updateMyProfile(prefs: Partial<ProfilePrefs>): Promise<Profile>;
  /** Upload a JPEG as the profile photo, or remove it with null. Needs internet. */
  setMyAvatar(jpeg: Uint8Array | null): Promise<Profile>;

  // ---- operator ----------------------------------------------------------
  getHouses(): Promise<House[]>;
  getNodeStatuses(): Promise<NodeStatus[]>;
  getThresholds(): Promise<ThresholdBand[]>;
  getActuatorStates(deviceId: string): Promise<ActuatorState[]>;
  getRecentCommands(deviceId: string): Promise<ActuatorCommand[]>;
  sendCommand(deviceId: string, actuator: ActuatorType, action: ActuatorAction): Promise<ActuatorCommand>;
  getAlerts(opts: { limit: number; before?: string }): Promise<AlertWithNode[]>;
  getAlert(id: number): Promise<AlertWithNode | null>;
  acknowledgeAlert(id: number): Promise<void>;
  getTrends(deviceIds: string[], parameter: Parameter, period: TrendPeriod): Promise<TrendPoint[]>;
  getEventLog(filter: HistoryFilter): Promise<EventLogItem[]>;
  /** Upsert this phone's token; `muted` mirrors Settings › Mute Alarm. */
  registerPushToken(token: string, platform: string, muted?: boolean): Promise<void>;
  removePushToken(token: string): Promise<void>;
  /** Validated 5-minute records built from Bluetooth samples; saved locally first, synced when online. */
  ingestBleReadings(deviceId: string, records: ReadingRecord[]): Promise<void>;
  ingestBleSamples(deviceId: string, samples: SensorSample[]): Promise<void>;
  /** The phone is connected to this node over Bluetooth right now (keeps it online on the server). */
  bleHeartbeat(deviceId: string): Promise<void>;
  /**
   * Register the signed-in user to the node with this serial key id (the ESP32
   * they are connected to) so its data may be uploaded. Returns the node id.
   * Needs internet; fails with code P0002 when no node has this serial.
   */
  claimBleNode(serial: string): Promise<string>;

  // ---- admin -------------------------------------------------------------
  listProfiles(): Promise<Profile[]>;
  createUser(input: CreateUserInput): Promise<Profile>;
  updateUser(input: UpdateUserInput): Promise<Profile>;
  setUserActive(userId: string, isActive: boolean): Promise<Profile>;
  resetUserPassword(userId: string, password: string): Promise<void>;
  listDevices(): Promise<Device[]>;
  saveHouse(input: HouseInput): Promise<House>;
  saveDevice(input: DeviceInput): Promise<Device>;
  rotateDeviceKey(deviceId: string): Promise<string>;
  saveThresholds(parameter: Parameter, bands: ThresholdBand[]): Promise<ThresholdBand[]>;
  saveCalibration(deviceId: string, input: CalibrationInput): Promise<Device>;
  getAlertSettings(): Promise<AlertSettings>;
  saveAlertSettings(patch: Partial<AlertSettings>): Promise<AlertSettings>;
  getTransmissions(filter: HistoryFilter): Promise<TransmissionRecord[]>;
  getActuatorLogs(filter: HistoryFilter): Promise<ActuatorLog[]>;
  getDeviceEvents(filter: HistoryFilter): Promise<DeviceEvent[]>;
  getAllAlerts(filter: HistoryFilter): Promise<AlertWithNode[]>;

  // ---- realtime ----------------------------------------------------------
  /** Subscribe to backend changes; returns an unsubscribe function. */
  subscribe(onChange: (source: ChangeSource) => void, onStatus?: (connected: boolean) => void): () => void;
}

/** Error with a message that is safe and plain enough to show to the farmer. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
