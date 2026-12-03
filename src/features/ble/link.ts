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
import { sensorSample, type SensorSample } from './samples';
import type { BleSession, FoundNode, Radio } from './session-types';

export type LinkState =
  | 'idle'
  | 'scanning'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'bluetooth_off'
  | 'permission_denied'
  /** Android 11 and older: Location must be on to scan for Bluetooth devices */
  | 'location_off'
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
  recentSamples: (BleSample & { at: number })[];
  localRecords: ReadingRecord[];
}

export interface LinkDeps {
  session: BleSession;
  ingest: (deviceId: string, records: ReadingRecord[]) => Promise<void>;
  /** Tell the server the node is alive (it marks nodes offline after a few silent minutes). */
  heartbeat: (deviceId: string) => Promise<void>;
  loadLocal?: (pairing: Pairing) => Promise<ReadingRecord[]>;
  saveLocal?: (pairing: Pairing, records: ReadingRecord[]) => Promise<ReadingRecord[]>;
  transferLocal?: (pairing: Pairing) => Promise<void>;
  saveSample?: (pairing: Pairing, sample: SensorSample) => Promise<void>;
  now: () => number;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  setInterval: typeof setInterval;
  clearInterval: typeof clearInterval;
}

export type BleLink = ReturnType<typeof createBleLink>;

const FLUSH_EVERY_MS = 10_000;
/** One live sample is saved and sent to the cloud per slot of this length. */
export const CLOUD_SAMPLE_EVERY_MS = 15_000;
const RECONNECT_MIN_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;
/** More often than the server's offline timeout (alert_settings.offline_timeout_minutes, ≥ 1 min). */
const HEARTBEAT_EVERY_MS = 60_000;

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
    recentSamples: [],
    localRecords: [],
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
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  /** The phone's Bluetooth radio, as last reported. */
  let radio: Radio = 'on';
  /** The connection attempt in progress, so overlapping requests share it. */
  let inFlight: Promise<void> | null = null;

  // Keep a finished window until local storage/the outbox accepts it. A failed
  // save must not be forgotten just because the collector has moved on.
  const pendingSaves = new Set<{ target: Pairing; records: ReadingRecord[]; sample?: SensorSample; saving: boolean }>();
  let lastSampleSlot: number | null = null;

  const retrySaves = () => {
    for (const batch of pendingSaves) {
      if (batch.saving) continue;
      batch.saving = true;
      const { target, records } = batch;
      void Promise.resolve().then<void | ReadingRecord[]>(() => {
        if (!pendingSaves.has(batch)) return;
        if (batch.sample) return deps.saveSample!(target, batch.sample);
        return target.deviceId
          ? deps.ingest(target.deviceId, records)
          : (deps.saveLocal?.(target, records) ?? Promise.reject(new Error('Local sensor storage is unavailable.')));
      }).then(
        (local) => {
          if (!pendingSaves.delete(batch) || pairing !== target) return;
          const stillWaiting = [...pendingSaves].some((b) => b.target === target);
          emit({
            ...(!stillWaiting ? { uploadError: null } : {}),
            ...(Array.isArray(local) ? { localRecords: local } : {}),
          });
        },
        (e: unknown) => {
          batch.saving = false;
          if (pendingSaves.has(batch) && pairing === target)
            emit({ uploadError: e instanceof Error ? e.message : String(e) });
        },
      );
    }
  };

  const send = (records: ReadingRecord[]) => {
    if (records.length === 0 || !pairing) return;
    pendingSaves.add({ target: pairing, records, saving: false });
    retrySaves();
  };

  const onMessage = (value: string) => {
    if (!wanted) return;
    const parsed = parseSample(value, 'base64');
    if (!parsed.ok) return emit({ badMessages: snap.badMessages + 1 });
    const { sample } = parsed;
    if (sample.serial && pairing?.serial && sample.serial !== pairing.serial) {
      return emit({ wrongNode: snap.wrongNode + 1 });
    }
    const at = deps.now();
    const slot = Math.floor(at / CLOUD_SAMPLE_EVERY_MS);
    if (pairing && deps.saveSample && slot !== lastSampleSlot) {
      lastSampleSlot = slot;
      pendingSaves.add({ target: pairing, records: [], sample: sensorSample(sample, slot * CLOUD_SAMPLE_EVERY_MS), saving: false });
      retrySaves();
    }
    const closed = collector.add(sample, at);
    emit({
      lastSample: sample,
      lastSampleAt: at,
      windowCount: collector.count,
      recentSamples: [...snap.recentSamples, { ...sample, at }].slice(-60),
    });
    send(closed);
  };

  // Windows also close while the link is down, so a drop never loses a finished window.
  const startFlushing = () => {
    if (flushTimer) return;
    flushTimer = deps.setInterval(() => {
      retrySaves();
      const closed = collector.flush(deps.now());
      if (closed.length === 0) return;
      emit({ windowCount: collector.count });
      send(closed);
    }, FLUSH_EVERY_MS);
  };

  const beat = () => {
    if (pairing?.deviceId) deps.heartbeat(pairing.deviceId).catch(() => undefined);
  };

  const startHeartbeat = () => {
    stopHeartbeat();
    beat();
    heartbeatTimer = deps.setInterval(beat, HEARTBEAT_EVERY_MS);
  };

  const stopHeartbeat = () => {
    if (heartbeatTimer) deps.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  };

  /** Bluetooth is off or not allowed: wait for the radio instead of retrying. */
  const radioBlocked = () => {
    if (radio === 'on') return false;
    clearReconnect();
    emit({ state: radio === 'off' ? 'bluetooth_off' : radio === 'unauthorized' ? 'permission_denied' : 'unavailable' });
    return true;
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
    stopHeartbeat();
    if (!wanted || radioBlocked()) return;
    emit({ state: 'reconnecting' });
    scheduleReconnect();
  };

  function tryConnect(): Promise<void> {
    if (!inFlight) {
      const target = pairing;
      inFlight = attemptConnect()
        .finally(() => {
          inFlight = null;
        })
        // The pairing changed while this attempt ran (e.g. the node was assigned
        // or registered): that attempt reported nothing, so connect for the new one.
        .then(() => (wanted && pairing && pairing !== target ? tryConnect() : undefined));
    }
    return inFlight;
  }

  async function attemptConnect(): Promise<void> {
    if (!wanted || !pairing) return;
    const target = pairing;
    try {
      await session.connect(target.peripheralId, onMessage, onLost);
      if (!wanted || pairing !== target) return;
      attempt = 0;
      emit({ state: 'connected' });
      startHeartbeat();
    } catch {
      if (!wanted || pairing !== target || radioBlocked()) return;
      emit({ state: 'reconnecting' });
      scheduleReconnect();
    }
  }

  const unsubscribeRadio = session.onRadio((next) => {
    radio = next;
    if (next !== 'on') {
      stopHeartbeat();
      radioBlocked();
      return;
    }
    if (snap.state === 'bluetooth_off' || snap.state === 'permission_denied' || snap.state === 'reconnecting') {
      clearReconnect();
      attempt = 0;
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
      // Bluetooth off: say so instead of "scanning" and then "nothing found".
      if (radioBlocked()) return;
      emit({ state: 'scanning', found: [] });
      stopScanFn = session.scan(
        (node) => {
          const at = snap.found.findIndex((n) => n.peripheralId === node.peripheralId);
          const found = at < 0 ? [...snap.found, node] : snap.found.map((n, i) => (i === at ? node : n));
          emit({ found });
        },
        (problem) => {
          stopScan();
          emit({ state: problem === 'failed' ? 'idle' : problem });
        },
      );
      scanTimer = deps.setTimeout(stopScan, SCAN_TIMEOUT_MS);
    },

    stopScan,

    async connect(p: Pairing) {
      if (!session.available) return;
      stopScan();
      clearReconnect();
      if (pairing && (pairing.deviceId !== p.deviceId || pairing.peripheralId !== p.peripheralId)) {
        send(collector.flush(Number.POSITIVE_INFINITY));
        collector = new WindowCollector();
        lastSampleSlot = null;
        emit({ windowCount: 0, lastSample: null, lastSampleAt: null, recentSamples: [], localRecords: [] });
      }
      pairing = p;
      if (!p.deviceId && deps.loadLocal) {
        try {
          const localRecords = await deps.loadLocal(p);
          if (pairing === p) emit({ localRecords });
        } catch (e) {
          emit({ uploadError: e instanceof Error ? e.message : String(e) });
        }
      }
      wanted = true;
      attempt = 0;
      if (!(await session.requestPermissions())) {
        wanted = false;
        return emit({ state: 'permission_denied' });
      }
      emit({ state: 'connecting', badMessages: 0, wrongNode: 0 });
      startFlushing();
      await tryConnect();
      if (p.deviceId && p.ownerId && deps.transferLocal) {
        try {
          await deps.transferLocal(p);
        } catch (e) {
          if (pairing === p) emit({ uploadError: e instanceof Error ? e.message : String(e) });
        }
      }
    },

    /** User-initiated: no reconnect. The open window still closes on time. */
    async disconnect() {
      wanted = false;
      clearReconnect();
      stopHeartbeat();
      await session.disconnect();
      if (snap.state !== 'bluetooth_off' && snap.state !== 'unavailable') emit({ state: 'idle' });
    },

    /** Sign-out: disconnect and drop everything kept for the previous user. */
    async reset() {
      wanted = false;
      pendingSaves.clear();
      lastSampleSlot = null;
      pairing = null;
      collector = new WindowCollector();
      stopScan();
      clearReconnect();
      stopHeartbeat();
      await session.disconnect();
      emit({
        state: snap.state === 'unavailable' ? 'unavailable' : 'idle',
        found: [],
        lastSample: null,
        lastSampleAt: null,
        windowCount: 0,
        badMessages: 0,
        wrongNode: 0,
        uploadError: null,
        recentSamples: [],
        localRecords: [],
      });
    },

    dispose() {
      wanted = false;
      stopScan();
      clearReconnect();
      stopHeartbeat();
      if (flushTimer) deps.clearInterval(flushTimer);
      flushTimer = null;
      unsubscribeRadio();
      listeners.clear();
    },
  };
}
