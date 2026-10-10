import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { BleErrorCode, BleManager, State, type Subscription } from 'react-native-ble-plx';

import { BLE_DEVICE_NAME, BLE_READING_CHAR_UUID, BLE_SERVICE_UUID } from './constants';
import type { BleSession, Radio } from './session-types';

export type { BleSession, FoundNode, Radio } from './session-types';

/**
 * The only module that talks to react-native-ble-plx (Android/iOS).
 * One BleManager for the app, created on first use.
 */

/** Expo Go and other builds without the native module: no Bluetooth (BleManager would throw). */
const available = NativeModules.BlePlx != null;

let manager: BleManager | null = null;
const ble = () => (manager ??= new BleManager());

/**
 * Each connect() or disconnect() starts a new generation. Callbacks from an
 * older one are ignored: ble-plx reports removed monitors as a cancelled error,
 * and a stale "lost" would tear down the current connection.
 */
let generation = 0;
/** The peripheral being connected or connected to (cancelled by disconnect). */
let currentId: string | null = null;
let subscriptions: Subscription[] = [];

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
  const old = subscriptions;
  subscriptions = [];
  for (const s of old) s.remove();
}

const cancel = (id: string) =>
  ble()
    .cancelDeviceConnection(id)
    .catch(() => undefined);

export const bleSession: BleSession = {
  available,

  requestPermissions,

  onRadio(cb) {
    if (!available) return () => undefined;
    const sub = ble().onStateChange((state) => {
      const radio = RADIO[state];
      if (radio) cb(radio);
    }, true);
    return () => sub.remove();
  },

  scan(onFound) {
    if (!available) return () => undefined;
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
    if (!available) throw new Error('Bluetooth is not available in this build');
    const gen = ++generation;
    clearSubscriptions();
    const m = ble();
    if (currentId && currentId !== peripheralId) await cancel(currentId);
    currentId = peripheralId;

    const superseded = () => gen !== generation;
    if (!(await m.isDeviceConnected(peripheralId).catch(() => false))) {
      await m.connectToDevice(peripheralId, Platform.OS === 'android' ? { requestMTU: MTU } : undefined);
    }
    if (superseded()) throw new Error('Connection was cancelled');
    await m.discoverAllServicesAndCharacteristicsForDevice(peripheralId);
    if (superseded()) throw new Error('Connection was cancelled');

    let lost = false;
    const lose = () => {
      if (lost || superseded()) return;
      lost = true;
      clearSubscriptions();
      currentId = null;
      // Close the GATT link too (e.g. the characteristic is missing), so a retry starts clean.
      void cancel(peripheralId);
      onLost();
    };
    subscriptions.push(m.onDeviceDisconnected(peripheralId, lose));
    subscriptions.push(
      m.monitorCharacteristicForDevice(peripheralId, BLE_SERVICE_UUID, BLE_READING_CHAR_UUID, (error, ch) => {
        if (superseded()) return;
        if (error) {
          if (error.errorCode !== BleErrorCode.OperationCancelled) lose();
          return;
        }
        if (ch?.value) onMessage(ch.value);
      }),
    );
  },

  async disconnect() {
    generation++;
    clearSubscriptions();
    const id = currentId;
    currentId = null;
    if (id && available) await cancel(id);
  },
};
