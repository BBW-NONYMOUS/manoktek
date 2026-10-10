/** A ManokTek node seen while scanning. */
export interface FoundNode {
  peripheralId: string;
  name: string;
  rssi: number | null;
}

export type Radio = 'on' | 'off' | 'unauthorized' | 'unsupported';

/** The phone's Bluetooth radio, as the link controller needs it. */
export interface BleSession {
  /** false on web */
  available: boolean;
  requestPermissions(): Promise<boolean>;
  onRadio(cb: (r: Radio) => void): () => void;
  /** Nodes advertising the ManokTek service; returns a function that stops the scan. */
  scan(onFound: (n: FoundNode) => void): () => void;
  /** Connect and subscribe to readings; `onLost` fires when the link drops unexpectedly. */
  connect(peripheralId: string, onMessage: (base64: string) => void, onLost: () => void): Promise<void>;
  disconnect(): Promise<void>;
}
