/** A ManokTek node seen while scanning. */
export interface FoundNode {
  peripheralId: string;
  name: string;
  rssi: number | null;
}

export type Radio = 'on' | 'off' | 'unauthorized' | 'unsupported';

/** Why a scan stopped: the phone must be fixed before it can find the ESP32. */
export type ScanProblem = 'bluetooth_off' | 'permission_denied' | 'location_off' | 'failed';

/** The phone's Bluetooth radio, as the link controller needs it. */
export interface BleSession {
  readRelays?: () => Promise<import('./relay-protocol').RelayState>;
  setRelay?: (command: import('./relay-protocol').RelayCommand) => Promise<import('./relay-protocol').RelayState>;
  /** false on web */
  available: boolean;
  requestPermissions(): Promise<boolean>;
  onRadio(cb: (r: Radio) => void): () => void;
  /** Nodes advertising the ManokTek service; returns a function that stops the scan. */
  scan(onFound: (n: FoundNode) => void, onError?: (problem: ScanProblem) => void): () => void;
  /** Connect and subscribe to readings; `onLost` fires when the link drops unexpectedly. */
  connect(peripheralId: string, onMessage: (base64: string) => void, onLost: () => void): Promise<void>;
  disconnect(): Promise<void>;
}
