import { Linking, Platform } from 'react-native';

import { Banner, Button } from '@/components';
import { useT } from '@/i18n';

import type { LinkState } from './link';

/** Android's "Allow this app to turn on Bluetooth?" dialog; else the Bluetooth settings. */
function turnOnBluetooth() {
  if (Platform.OS !== 'android') return Linking.openSettings();
  return Linking.sendIntent('android.bluetooth.adapter.action.REQUEST_ENABLE').catch(() =>
    Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS'),
  );
}

const openLocationSettings = () => Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS');

/**
 * What the phone must fix before it can reach the ESP32 over Bluetooth —
 * Bluetooth off, permission refused, Location off (Android 11 and older) —
 * each with a one-tap fix. `onRetry` asks for the permission again.
 */
export function BleProblems({ state, onRetry }: { state: LinkState; onRetry: () => void }) {
  const t = useT();

  if (state === 'bluetooth_off') {
    return (
      <>
        <Banner tone="warning" icon="bluetooth-off" message={t('ble.bluetoothOff')} />
        <Button label={t('ble.turnOn')} icon="bluetooth" onPress={() => void turnOnBluetooth().catch(() => undefined)} />
      </>
    );
  }

  if (state === 'permission_denied') {
    return (
      <>
        <Banner tone="warning" icon="bluetooth-off" message={t('ble.permission')} />
        <Button label={t('ble.allow')} icon="bluetooth" onPress={onRetry} />
        <Button label={t('ble.openSettings')} variant="outline" onPress={() => void Linking.openSettings()} />
      </>
    );
  }

  if (state === 'location_off') {
    return (
      <>
        <Banner tone="warning" icon="map-marker-off" message={t('ble.locationOff')} />
        <Button
          label={t('ble.turnOnLocation')}
          icon="map-marker"
          onPress={() => void openLocationSettings().catch(() => Linking.openSettings())}
        />
      </>
    );
  }

  return null;
}
