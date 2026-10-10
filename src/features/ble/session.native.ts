import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, State, type Subscription } from 'react-native-ble-plx';

import { BLE_DEVICE_NAME, BLE_READING_CHAR_UUID, BLE_SERVICE_UUID } from './constants';
import type { BleSession, Radio } from './session-types';

export type { BleSession, FoundNode, Radio } from './session-types';

/**
 * The only module that talks to react-native-ble-plx (Android/iOS).
 * One BleManager for the app, created on first use.
 */
let manager: BleManager | null = null;
const ble = () => (manager ??= new BleManager());

let connectedId: string | null = null;
let subscriptions: Subscription[] = [];
/** Set while we disconnect on purpose, so it is not reported as a lost link. */
let closing = false;

const RADIO: Partial<Record<State, Radio>> = {
  [State.PoweredOn]: 'on',
  [State.PoweredOff]: 'off',
  [State.Unauthorized]: 'unauthorized',
  [State.Unsupported]: 'unsupported',
};

/** Larger packets so one JSON sample fits in a notification (Android default is 20 bytes). */
const MTU = 185;

const same = (a: string | null | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();

async function requestPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true; // iOS asks on first use (NSBluetoothAlwaysUsageDescription)
  const { PERMISSIONS, RESULTS } = PermissionsAndroid;
  const wanted =
    Number(Platform.Version) >= 31
      ? [PERMISSIONS.BLUETOOTH_SCAN, PERMISSIONS.BLUETOOTH_CONNECT]
      : [PERMISSIONS.ACCESS_FINE_LOCATION];
  const result = await PermissionsAndroid.requestMultiple(wanted);
  return wanted.every((p) => result[p] === RESULTS.GRANTED);
}

function clearSubscriptions() {
  for (const s of subscriptions) s.remove();
  subscriptions = [];
}

export const bleSession: BleSession = {
  available: true,

  requestPermissions,

  onRadio(cb) {
    const sub = ble().onStateChange((state) => {
      const radio = RADIO[state];
      if (radio) cb(radio);
    }, true);
    return () => sub.remove();
  },

  scan(onFound) {
    // Not filtered by service UUID: many ESP32 sketches advertise only their name.
    void ble().startDeviceScan(null, { allowDuplicates: false }, (error, device) => {
      if (error || !device) return;
      const name = device.name ?? device.localName ?? '';
      const hasService = device.serviceUUIDs?.some((u) => same(u, BLE_SERVICE_UUID)) ?? false;
      if (name !== BLE_DEVICE_NAME && !hasService) return;
      onFound({ peripheralId: device.id, name: name || BLE_DEVICE_NAME, rssi: device.rssi ?? null });
    });
    return () => void ble().stopDeviceScan();
  },

  async connect(peripheralId, onMessage, onLost) {
    clearSubscriptions();
    const m = ble();
    if (connectedId && connectedId !== peripheralId) {
      closing = true;
      await m.cancelDeviceConnection(connectedId).catch(() => undefined);
      closing = false;
    }
    if (!(await m.isDeviceConnected(peripheralId).catch(() => false))) {
      await m.connectToDevice(peripheralId, Platform.OS === 'android' ? { requestMTU: MTU } : undefined);
    }
    await m.discoverAllServicesAndCharacteristicsForDevice(peripheralId);
    connectedId = peripheralId;

    let lost = false;
    const lose = () => {
      if (lost || closing) return;
      lost = true;
      clearSubscriptions();
      connectedId = null;
      onLost();
    };
    subscriptions.push(m.onDeviceDisconnected(peripheralId, lose));
    subscriptions.push(
      m.monitorCharacteristicForDevice(peripheralId, BLE_SERVICE_UUID, BLE_READING_CHAR_UUID, (error, ch) => {
        if (error) return lose();
        if (ch?.value) onMessage(ch.value);
      }),
    );
  },

  async disconnect() {
    clearSubscriptions();
    if (!connectedId) return;
    closing = true;
    try {
      await ble().cancelDeviceConnection(connectedId);
    } catch {
      /* already gone */
    } finally {
      connectedId = null;
      closing = false;
    }
  },
};
