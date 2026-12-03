import type { BleSession } from './session-types';

export type { BleSession, FoundNode, Radio, ScanProblem } from './session-types';

// Web: no Bluetooth (see session.native.ts for Android/iOS).
export const bleSession: BleSession = {
  available: false,
  requestPermissions: async () => false,
  onRadio: () => () => undefined,
  scan: () => () => undefined,
  connect: () => Promise.reject(new Error('Bluetooth is not available on the web')),
  disconnect: async () => undefined,
};
