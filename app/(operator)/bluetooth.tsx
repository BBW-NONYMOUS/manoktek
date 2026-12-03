import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Banner, Button, Card, ListRow, Screen, Text } from '@/components';
import { ApiError } from '@/data';
import { useAllDevices } from '@/features/admin/hooks';
import { useAuth } from '@/features/auth/AuthProvider';
import { BleProblems } from '@/features/ble/BleProblems';
import type { FoundNode } from '@/features/ble/session';
import { useBle } from '@/features/ble/useBle';
import { useNodeStatuses } from '@/features/dashboard/hooks';
import { BLE_DEFAULT_SERIAL, BLE_DEVICE_NAME } from '@/features/ble/constants';
import { LiveSensorAnalytics } from '@/features/ble/LiveSensorAnalytics';
import { registerBleNode } from '@/features/ble/register';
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
  const { profile, isAdmin } = useAuth();
  const [picking, setPicking] = useState<FoundNode | null>(null);
  const [scanned, setScanned] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);

  if (ble.state === 'unavailable') {
    return (
      <Screen>
        <Card style={styles.card}>
          <Text>{t('ble.unavailable')}</Text>
        </Card>
      </Screen>
    );
  }

  const nodeName = (deviceId: string | null) => {
    if (!deviceId) return BLE_DEVICE_NAME;
    const n = nodes.data?.find((x) => x.device_id === deviceId);
    return n ? `${n.device_name} · ${n.house_name}` : deviceId.slice(0, 8);
  };
  const serialOf = (deviceId: string) => devices.data?.find((d) => d.id === deviceId)?.serial_id ?? null;
  /** The serial key id this ESP32 sends (firmware default until it has sent one). */
  const serial = ble.lastSample?.serial ?? BLE_DEFAULT_SERIAL;
  const registeredHere = (nodes.data ?? []).some((n) => serialOf(n.device_id) === serial);

  /** Register this ESP32 as a node, then connect to it as that node so its data goes to the cloud. */
  const register = async (target: FoundNode) => {
    if (!profile) return;
    setRegisterError(null);
    setRegistering(true);
    try {
      const device = await registerBleNode(serial, profile.id);
      setPicking(null);
      await ble.pairAndConnect(target, device.id, serial);
    } catch (e) {
      setRegisterError(e instanceof ApiError ? e.message : t('common.errorTitle'));
    } finally {
      setRegistering(false);
    }
  };

  const problems = (
    <BleProblems
      state={ble.state}
      onRetry={() => {
        if (ble.pairing) void ble.connect();
        else void ble.startScan();
      }}
    />
  );

  if (ble.pairing && !picking) {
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
    const direct = !ble.pairing.deviceId;
    return (
      <Screen scroll>
        {problems}
        {direct ? <Banner tone="info" icon="bluetooth" message={t('ble.directInfo')} /> : null}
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
          <Text color="textMuted">
            {direct ? t('ble.savedLocal', { count: ble.localRecords.length }) : t('ble.waiting', { count: waiting })}
          </Text>
          {s?.ammoniaRawAdc !== undefined ? (
            <Text>{t('ble.ammoniaRaw', { raw: s.ammoniaRawAdc })}</Text>
          ) : null}
          {s?.lightRawAdc !== undefined ? <Text>{t('ble.lightRaw', { raw: s.lightRawAdc })}</Text> : null}
          {s?.fanOn !== undefined && s.bulbOn !== undefined ? (
            <Text>{t('ble.liveRelayState', {
              fan: t(s.fanOn ? 'ble.outputOn' : 'ble.outputOff'),
              bulb: t(s.bulbOn ? 'ble.outputOn' : 'ble.outputOff'),
            })}</Text>
          ) : null}
          {!direct ? <Text color="textMuted">{t('ble.liveRecording')}</Text> : null}
          {s && (s.lightRawAdc === undefined || s.fanOn === undefined || s.bulbOn === undefined)
            ? <Text color="textMuted">{t('ble.extendedFirmwareNeeded')}</Text> : null}
          {s?.ammoniaDiagnostic ? (
            <Banner tone="warning" icon="information-outline" message={
              s.ammoniaDiagnostic === 'CAL REQUIRED'
                ? t('ble.ammoniaCalibrationRequired')
                : s.ammoniaDiagnostic === 'CALIBRATING'
                  ? t('ble.ammoniaCalibrating')
                  : t('ble.ammoniaDiagnostic', { status: s.ammoniaDiagnostic })
            } />
          ) : s && !Number.isFinite(s.ammonia) && s.ammoniaWarning !== 'HIGH'
            ? <Text color="textMuted">{t('ble.ammoniaUnavailable')}</Text> : null}
          {s?.ammoniaWarning && !s.ammoniaEstimated && !s.ammoniaDiagnostic
            && (Number.isFinite(s.ammonia) || s.ammoniaWarning === 'HIGH') ? (
            <Banner
              tone={s.ammoniaWarning === 'HIGH' ? 'danger' : s.ammoniaWarning === 'MODERATE' ? 'warning' : 'info'}
              icon="information-outline"
              message={t('ble.ammoniaStatus', { level: t(`risk.badge.${s.ammoniaWarning.toLowerCase()}`) })}
            />
          ) : null}
          {s?.ammoniaEstimated && Number.isFinite(s.ammonia) ? (
            <Banner
              tone="warning"
              icon="information-outline"
              message={t('ble.ammoniaEstimate', { raw: s.ammoniaRawAdc ?? '—' })}
            />
          ) : null}
        </Card>
        <LiveSensorAnalytics recentSamples={ble.recentSamples} localRecords={ble.localRecords} />
        {ble.badMessages > 0 ? (
          <Banner tone="info" icon="message-alert-outline" message={t('ble.badMessages', { count: ble.badMessages })} />
        ) : null}
        {ble.wrongNode > 0 ? <Banner tone="warning" icon="alert-outline" message={t('ble.wrongNode')} /> : null}
        {ble.uploadError ? <Banner tone="danger" icon="alert-circle-outline" message={ble.uploadError} /> : null}
        <View style={styles.actions}>
          {direct && !registeredHere && isAdmin ? (
            <>
              <Button
                label={t('ble.registerNode')}
                icon="database-plus"
                loading={registering}
                onPress={() =>
                  void register({ peripheralId: ble.pairing!.peripheralId, name: BLE_DEVICE_NAME, rssi: null })
                }
              />
              <Text color="textMuted">{t('ble.registerInfo', { serial })}</Text>
              {registerError ? <Banner tone="danger" icon="alert-circle-outline" message={registerError} /> : null}
            </>
          ) : null}
          {direct && !registeredHere && !isAdmin ? (
            <Banner tone="info" icon="database" message={t('ble.askAdmin', { serial })} />
          ) : null}
          {direct ? (
            <Button
              label={t('ble.assignNode')}
              variant="outline"
              onPress={() => setPicking({ peripheralId: ble.pairing!.peripheralId, name: BLE_DEVICE_NAME, rssi: null })}
            />
          ) : null}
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
    // This ESP32's own node first.
    const choices = [...(nodes.data ?? [])].sort(
      (a, b) => Number(serialOf(b.device_id) === serial) - Number(serialOf(a.device_id) === serial),
    );
    return (
      <Screen scroll>
        <Text variant="title" accessibilityRole="header">
          {t('ble.pickNode')}
        </Text>
        {!registeredHere && isAdmin ? (
          <>
            <Button label={t('ble.registerNode')} icon="database-plus" loading={registering} onPress={() => void register(picking)} />
            <Text color="textMuted">{t('ble.registerInfo', { serial })}</Text>
            {registerError ? <Banner tone="danger" icon="alert-circle-outline" message={registerError} /> : null}
          </>
        ) : null}
        {!registeredHere && !isAdmin ? (
          <Banner tone="info" icon="database" message={t('ble.askAdmin', { serial })} />
        ) : null}
        <Button
          label={t('ble.connectDirect')}
          variant={!registeredHere && isAdmin ? 'outline' : undefined}
          onPress={() => {
            const target = picking;
            setPicking(null);
            void ble.pairAndConnect(target, null, null);
          }}
        />
        <Text color="textMuted">{t('ble.directInfo')}</Text>
        {!nodes.data?.length ? <Text>{t('ble.noRegisteredNodes')}</Text> : null}
        <Card style={styles.list}>
          {choices.map((n) => (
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
                // Nothing to choose from: connect, and the app registers this user to the sensor by itself.
                if (nodes.data?.length) setPicking(n);
                else void ble.pairAndConnect(n, null, null);
              }}
            />
          ))}
        </Card>
      ) : scanned && ble.state === 'idle' ? (
        <>
          <Text variant="bodyStrong" align="center">
            {t('ble.noneFound')}
          </Text>
          <Text color="textMuted" align="center">
            {t('ble.noneFoundHint')}
          </Text>
        </>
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
