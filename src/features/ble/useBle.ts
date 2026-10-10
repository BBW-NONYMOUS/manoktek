import { useEffect, useSyncExternalStore } from 'react';

import { api } from '@/data';

import { createBleLink, type BleLink, type LinkSnapshot } from './link';
import { usePairings, type Pairing } from './pairings';
import { bleSession, type FoundNode } from './session';

/** One link for the whole app, so readings keep coming while other screens are open. */
let link: BleLink | null = null;
const getLink = () =>
  (link ??= createBleLink({
    session: bleSession,
    ingest: (deviceId, records) => api.ingestBleReadings(deviceId, records),
    heartbeat: (deviceId) => api.bleHeartbeat(deviceId),
    now: Date.now,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  }));

/** Peripheral we already started automatically (a manual Disconnect is not undone). */
let autoStarted: string | null = null;

/** Sign-out: disconnect, drop the open window and forget the sensor (it may not be the next user's). */
export async function resetBle(): Promise<void> {
  autoStarted = null;
  usePairings.getState().forget();
  await link?.reset();
}

/** Mounted once in the operator layout: reconnect to the saved sensor when the app opens. */
export function useBleAutoConnect() {
  const pairing = usePairings((s) => s.pairing);
  useEffect(() => {
    if (!pairing || autoStarted === pairing.peripheralId) return;
    autoStarted = pairing.peripheralId;
    void getLink().connect(pairing);
  }, [pairing]);
}

export function useBle(): LinkSnapshot & {
  pairing: Pairing | null;
  startScan: () => Promise<void>;
  stopScan: () => void;
  pairAndConnect: (node: FoundNode, deviceId: string, serial: string | null) => Promise<void>;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  forget: () => Promise<void>;
} {
  const l = getLink();
  const snap = useSyncExternalStore(l.subscribe, l.getSnapshot);
  const pairing = usePairings((s) => s.pairing);

  return {
    ...snap,
    pairing,
    startScan: () => l.startScan(),
    stopScan: () => l.stopScan(),
    async pairAndConnect(node, deviceId, serial) {
      const p: Pairing = { deviceId, peripheralId: node.peripheralId, serial };
      autoStarted = p.peripheralId;
      usePairings.getState().pair(p);
      await l.connect(p);
    },
    async connect() {
      if (pairing) await l.connect(pairing);
    },
    disconnect: () => l.disconnect(),
    async forget() {
      await l.disconnect();
      usePairings.getState().forget();
    },
  };
}
