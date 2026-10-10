import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { Banner, Button, Card, ListRow, Screen, Text } from '@/components';
import { useAllDevices } from '@/features/admin/hooks';
import type { FoundNode } from '@/features/ble/session';
import { useBle } from '@/features/ble/useBle';
import { useNodeStatuses } from '@/features/dashboard/hooks';
import { useT } from '@/i18n';
import { useSyncStatus } from '@/offline/status';
import { makeStyles } from '@/theme';

const fmt = (v: number, unit: string) => (Number.isFinite(v) ? `${v} ${unit}` : '—');

/** Pair with an ESP32 over Bluetooth and watch its readings arrive. */
export default function BluetoothScreen() {
  const t = useT();
  const styles = useStyles();
  const ble = useBle();
  const nodes = useNodeStatuses();
  const devices = useAllDevices();
  const waiting = useSyncStatus((s) => s.pending);
  const [picking, setPicking] = useState<FoundNode | null>(null);
  const [scanned, setScanned] = useState(false);

  if (ble.state === 'unavailable') {
    return (
      <Screen>
        <Card style={styles.card}>
          <Text>{t('ble.unavailable')}</Text>
        </Card>
      </Screen>
    );
  }

  const nodeName = (deviceId: string) => {
    const n = nodes.data?.find((x) => x.device_id === deviceId);
    return n ? `${n.device_name} · ${n.house_name}` : deviceId.slice(0, 8);
  };
  const serialOf = (deviceId: string) => devices.data?.find((d) => d.id === deviceId)?.serial_id ?? null;

  const problems = (
    <>
      {ble.state === 'permission_denied' ? (
        <>
          <Banner tone="warning" icon="bluetooth-off" message={t('ble.permission')} />
          <Button label={t('ble.openSettings')} variant="outline" onPress={() => void Linking.openSettings()} />
        </>
      ) : null}
      {ble.state === 'bluetooth_off' ? (
        <Banner tone="warning" icon="bluetooth-off" message={t('ble.bluetoothOff')} />
      ) : null}
    </>
  );

  if (ble.pairing) {
    const active = ble.state === 'connected' || ble.state === 'connecting' || ble.state === 'reconnecting';
    const status =
      ble.state === 'connected'
        ? t('ble.connected')
        : ble.state === 'connecting'
          ? t('ble.connecting')
          : ble.state === 'reconnecting'
            ? t('ble.reconnecting')
            : t('ble.notConnected');
    const s = ble.lastSample;
    return (
      <Screen scroll>
        {problems}
        <Card style={styles.card}>
          <Text variant="caption" color="textMuted">
            {t('ble.paired')}
          </Text>
          <Text variant="title">{nodeName(ble.pairing.deviceId)}</Text>
          <Text accessibilityLiveRegion="polite">{status}</Text>
          {s ? (
            <Text>
              {t('ble.lastReading', {
                value: `${fmt(s.temperature, '°C')} · ${fmt(s.humidity, '%')} · ${fmt(s.ammonia, 'ppm')}`,
              })}
            </Text>
          ) : null}
          <Text>{t('ble.samples', { count: ble.windowCount })}</Text>
          <Text color="textMuted">{t('ble.waiting', { count: waiting })}</Text>
        </Card>
        {ble.badMessages > 0 ? (
          <Banner tone="info" icon="message-alert-outline" message={t('ble.badMessages', { count: ble.badMessages })} />
        ) : null}
        {ble.wrongNode > 0 ? <Banner tone="warning" icon="alert-outline" message={t('ble.wrongNode')} /> : null}
        {ble.uploadError ? <Banner tone="danger" icon="alert-circle-outline" message={ble.uploadError} /> : null}
        <View style={styles.actions}>
          {active ? (
            <Button label={t('ble.disconnect')} variant="outline" onPress={() => void ble.disconnect()} />
          ) : (
            <Button label={t('ble.connect')} onPress={() => void ble.connect()} />
          )}
          <Button label={t('ble.forget')} variant="ghost" onPress={() => void ble.forget()} />
        </View>
      </Screen>
    );
  }

  if (picking) {
    return (
      <Screen scroll>
        <Text variant="title" accessibilityRole="header">
          {t('ble.pickNode')}
        </Text>
        <Card style={styles.list}>
          {(nodes.data ?? []).map((n) => (
            <ListRow
              key={n.device_id}
              icon="access-point"
              title={`${n.device_name} · ${n.house_name}`}
              onPress={() => {
                setPicking(null);
                void ble.pairAndConnect(picking, n.device_id, serialOf(n.device_id));
              }}
            />
          ))}
        </Card>
        <Button label={t('common.cancel')} variant="ghost" onPress={() => setPicking(null)} />
      </Screen>
    );
  }

  const scanning = ble.state === 'scanning';
  return (
    <Screen scroll>
      {problems}
      <Button
        label={t('ble.scan')}
        icon="bluetooth"
        loading={scanning}
        disabled={scanning}
        onPress={() => {
          setScanned(true);
          void ble.startScan();
        }}
      />
      {scanning ? (
        <Text color="textMuted" align="center">
          {t('ble.scanning')}
        </Text>
      ) : null}
      {ble.found.length > 0 ? (
        <Card style={styles.list}>
          {ble.found.map((n) => (
            <ListRow
              key={n.peripheralId}
              icon="bluetooth"
              title={n.name}
              subtitle={n.rssi === null ? n.peripheralId : `${n.peripheralId} · ${n.rssi} dBm`}
              onPress={() => {
                ble.stopScan();
                setPicking(n);
              }}
            />
          ))}
        </Card>
      ) : scanned && !scanning ? (
        <Text color="textMuted" align="center">
          {t('ble.noneFound')}
        </Text>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    card: { gap: t.spacing.sm },
    list: { paddingVertical: t.spacing.xs },
    actions: { gap: t.spacing.md, marginTop: t.spacing.md },
  }),
);
