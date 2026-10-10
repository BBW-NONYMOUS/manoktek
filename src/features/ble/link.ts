/**
 * Drives the Bluetooth link to one ESP32: scan, connect, read samples, build
 * 5-minute records and hand them to the offline API. No React and no direct
 * Bluetooth calls: the session and timers are injected, so it is testable.
 */
import type { ReadingRecord } from '@/shared/risk';

import { WindowCollector } from './collector';
import { SCAN_TIMEOUT_MS } from './constants';
import type { Pairing } from './pairings';
import { parseSample, type BleSample } from './payload';
import type { BleSession, FoundNode } from './session-types';

export type LinkState =
  | 'idle'
  | 'scanning'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'bluetooth_off'
  | 'permission_denied'
  | 'unavailable';

export interface LinkSnapshot {
  state: LinkState;
  found: FoundNode[];
  lastSample: BleSample | null;
  lastSampleAt: number | null;
  /** Samples in the open 5-minute window */
  windowCount: number;
  /** Messages that could not be read */
  badMessages: number;
  /** Messages from a node with another serial key id (ignored) */
  wrongNode: number;
  uploadError: string | null;
}

export interface LinkDeps {
  session: BleSession;
  ingest: (deviceId: string, records: ReadingRecord[]) => Promise<void>;
  now: () => number;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  setInterval: typeof setInterval;
  clearInterval: typeof clearInterval;
}

export type BleLink = ReturnType<typeof createBleLink>;

const FLUSH_EVERY_MS = 10_000;
const RECONNECT_MIN_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;

export function createBleLink(deps: LinkDeps) {
  const { session } = deps;
  let snap: LinkSnapshot = {
    state: session.available ? 'idle' : 'unavailable',
    found: [],
    lastSample: null,
    lastSampleAt: null,
    windowCount: 0,
    badMessages: 0,
    wrongNode: 0,
    uploadError: null,
  };
  const listeners = new Set<(s: LinkSnapshot) => void>();
  const emit = (patch: Partial<LinkSnapshot>) => {
    snap = { ...snap, ...patch };
    for (const l of listeners) l(snap);
  };

  let collector = new WindowCollector();
  let pairing: Pairing | null = null;
  /** The user wants to be connected (reconnect when the link drops). */
  let wanted = false;
  let attempt = 0;
  let stopScanFn: (() => void) | null = null;
  let scanTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let flushTimer: ReturnType<typeof setInterval> | null = null;

  const send = (records: ReadingRecord[]) => {
    if (records.length === 0 || !pairing) return;
    deps.ingest(pairing.deviceId, records).then(
      () => emit({ uploadError: null }),
      (e: unknown) => emit({ uploadError: e instanceof Error ? e.message : String(e) }),
    );
  };

  const onMessage = (value: string) => {
    const parsed = parseSample(value, 'base64');
    if (!parsed.ok) return emit({ badMessages: snap.badMessages + 1 });
    const { sample } = parsed;
    if (sample.serial && pairing?.serial && sample.serial !== pairing.serial) {
      return emit({ wrongNode: snap.wrongNode + 1 });
    }
    const at = deps.now();
    const closed = collector.add(sample, at);
    emit({ lastSample: sample, lastSampleAt: at, windowCount: collector.count });
    send(closed);
  };

  // Windows also close while the link is down, so a drop never loses a finished window.
  const startFlushing = () => {
    if (flushTimer) return;
    flushTimer = deps.setInterval(() => {
      const closed = collector.flush(deps.now());
      if (closed.length === 0) return;
      emit({ windowCount: collector.count });
      send(closed);
    }, FLUSH_EVERY_MS);
  };

  const clearReconnect = () => {
    if (reconnectTimer) deps.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  };

  /** 2 s, 4 s, 8 s … up to 30 s */
  const scheduleReconnect = () => {
    clearReconnect();
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** attempt);
    attempt++;
    reconnectTimer = deps.setTimeout(() => void tryConnect(), delay);
  };

  const onLost = () => {
    if (!wanted) return;
    emit({ state: 'reconnecting' });
    scheduleReconnect();
  };

  async function tryConnect(): Promise<void> {
    if (!wanted || !pairing) return;
    const target = pairing;
    try {
      await session.connect(target.peripheralId, onMessage, onLost);
      if (!wanted || pairing !== target) return;
      attempt = 0;
      emit({ state: 'connected' });
    } catch {
      if (!wanted || pairing !== target) return;
      if (snap.state === 'bluetooth_off' || snap.state === 'permission_denied') return;
      emit({ state: 'reconnecting' });
      scheduleReconnect();
    }
  }

  const unsubscribeRadio = session.onRadio((radio) => {
    if (radio === 'off') return emit({ state: 'bluetooth_off' });
    if (radio === 'unauthorized') return emit({ state: 'permission_denied' });
    if (radio === 'unsupported') return emit({ state: 'unavailable' });
    if (snap.state === 'bluetooth_off' || snap.state === 'permission_denied') {
      emit({ state: wanted ? 'connecting' : 'idle' });
      if (wanted) void tryConnect();
    }
  });

  function stopScan() {
    if (scanTimer) deps.clearTimeout(scanTimer);
    scanTimer = null;
    stopScanFn?.();
    stopScanFn = null;
    if (snap.state === 'scanning') emit({ state: 'idle' });
  }

  return {
    subscribe(cb: (s: LinkSnapshot) => void) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    getSnapshot: () => snap,

    async startScan() {
      if (!session.available) return;
      if (!(await session.requestPermissions())) return emit({ state: 'permission_denied' });
      stopScan();
      emit({ state: 'scanning', found: [] });
      stopScanFn = session.scan((node) => {
        const at = snap.found.findIndex((n) => n.peripheralId === node.peripheralId);
        const found = at < 0 ? [...snap.found, node] : snap.found.map((n, i) => (i === at ? node : n));
        emit({ found });
      });
      scanTimer = deps.setTimeout(stopScan, SCAN_TIMEOUT_MS);
    },

    stopScan,

    async connect(p: Pairing) {
      if (!session.available) return;
      stopScan();
      clearReconnect();
      if (pairing && pairing.deviceId !== p.deviceId) {
        collector = new WindowCollector();
        emit({ windowCount: 0, lastSample: null, lastSampleAt: null });
      }
      pairing = p;
      wanted = true;
      attempt = 0;
      if (!(await session.requestPermissions())) {
        wanted = false;
        return emit({ state: 'permission_denied' });
      }
      emit({ state: 'connecting', badMessages: 0, wrongNode: 0 });
      startFlushing();
      await tryConnect();
    },

    /** User-initiated: no reconnect. The open window still closes on time. */
    async disconnect() {
      wanted = false;
      clearReconnect();
      await session.disconnect();
      if (snap.state !== 'bluetooth_off' && snap.state !== 'unavailable') emit({ state: 'idle' });
    },

    dispose() {
      wanted = false;
      stopScan();
      clearReconnect();
      if (flushTimer) deps.clearInterval(flushTimer);
      flushTimer = null;
      unsubscribeRadio();
      listeners.clear();
    },
  };
}
