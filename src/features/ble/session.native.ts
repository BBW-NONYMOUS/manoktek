import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { BleErrorCode, BleManager, State, type Subscription } from 'react-native-ble-plx';

import { BLE_CONTROL_CHAR_UUID, BLE_DEVICE_NAME, BLE_READING_CHAR_UUID, BLE_SERVICE_UUID } from './constants';
import { parseRelayState } from './relay-protocol';
import type { BleSession, Radio, ScanProblem } from './session-types';

export type { BleSession, FoundNode, Radio, ScanProblem } from './session-types';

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

/** Scan errors the user can fix (Android 11 and older need Location turned on to scan). */
const SCAN_PROBLEM: Partial<Record<BleErrorCode, ScanProblem>> = {
  [BleErrorCode.BluetoothPoweredOff]: 'bluetooth_off',
  [BleErrorCode.BluetoothUnauthorized]: 'permission_denied',
  [BleErrorCode.LocationServicesDisabled]: 'location_off',
};

/** Larger packets so one JSON sample fits in a notification (Android default is 20 bytes). */
const MTU = 185;
let relaySequence = Date.now() % 2_000_000_000;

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
  async readRelays() {
    if (!available || !currentId) throw new Error('Connect to the ESP32 first.');
    const id = currentId;
    const gen = generation;
    const ch = await ble().readCharacteristicForDevice(id, BLE_SERVICE_UUID, BLE_CONTROL_CHAR_UUID);
    if (gen !== generation || currentId !== id) throw new Error('Bluetooth connection changed.');
    if (!ch.value) throw new Error('ESP32 relay status is unavailable. Update its firmware.');
    return parseRelayState(ch.value);
  },
  async setRelay(command) {
    if (!available || !currentId) throw new Error('Connect to the ESP32 first.');
    const id = currentId;
    const gen = generation;
    relaySequence = (relaySequence % 1_999_999_999) + 1;
    const seq = relaySequence;
    await ble().writeCharacteristicWithResponseForDevice(
      id,
      BLE_SERVICE_UUID,
      BLE_CONTROL_CHAR_UUID,
      btoa(JSON.stringify({ ...command, seq })),
    );
    if (gen !== generation || currentId !== id) throw new Error('Bluetooth connection changed.');
    const state = await this.readRelays!();
    if (
      state.ack !== seq ||
      ('fan' in command && state.fan !== command.fan) ||
      ('bulb' in command && state.bulb !== command.bulb) ||
      ('auto' in command && (state.fan_manual || state.bulb_manual))
    ) {
      throw new Error('ESP32 did not confirm this command. Check the current switch state.');
    }
    return state;
  },

  requestPermissions,

  onRadio(cb) {
    if (!available) return () => undefined;
    const sub = ble().onStateChange((state) => {
      const radio = RADIO[state];
      if (radio) cb(radio);
    }, true);
    return () => sub.remove();
  },

  scan(onFound, onError) {
    if (!available) return () => undefined;
    // Not filtered by service UUID: many ESP32 sketches advertise only their name.
    void ble().startDeviceScan(null, { allowDuplicates: false }, (error, device) => {
      if (error) {
        onError?.(SCAN_PROBLEM[error.errorCode] ?? 'failed');
        return;
      }
      if (!device) return;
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
    const superseded = () => gen !== generation;
    if (currentId && currentId !== peripheralId) await cancel(currentId);
    if (superseded()) throw new Error('Connection was cancelled');
    currentId = peripheralId;

    if (!(await m.isDeviceConnected(peripheralId).catch(() => false))) {
      await m.connectToDevice(
        peripheralId,
        Platform.OS === 'android' ? { requestMTU: MTU, refreshGatt: 'OnConnected' } : undefined,
      );
    }
    if (superseded()) {
      // disconnect() ran meanwhile and no newer connect owns this peripheral: do not leave the link open.
      if (currentId !== peripheralId) void cancel(peripheralId);
      throw new Error('Connection was cancelled');
    }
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
    // READ exposes the latest cached sample immediately; notifications then
    // keep it current. Older sketches can return {} or fail this optional read.
    try {
      const ch = await m.readCharacteristicForDevice(peripheralId, BLE_SERVICE_UUID, BLE_READING_CHAR_UUID);
      if (!superseded() && !lost && ch.value) onMessage(ch.value);
    } catch {
      // A read failure must not remove an otherwise working notification link.
    }
    // The link dropped during setup: report a failed connect, not a working one.
    if (lost) throw new Error('Connection was lost');
  },

  async disconnect() {
    generation++;
    clearSubscriptions();
    const id = currentId;
    currentId = null;
    if (id && available) await cancel(id);
  },
};
