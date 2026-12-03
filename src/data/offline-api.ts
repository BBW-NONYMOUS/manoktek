/**
 * Offline-first ManokApi for Android/iOS.
 *
 * Reads come from the local SQLite copy (last 7 days, kept fresh by the sync
 * engine); older history and server-only actions go to Supabase. Changes are
 * written locally and queued; when online they are sent immediately, and
 * server refusals are reported exactly like before.
 */
import { onlineManager } from '@tanstack/react-query';
import { uuid } from 'expo';

import { t } from '@/i18n';
import { getRecord, listRecords, type LocalDb } from '@/offline/db';
import { syncEngine } from '@/offline';
import { applyLocal, currentVersion, removePlaceholder, storeProfile } from '@/offline/ops';
import {
  enqueue,
  getOutboxRow,
  pendingForEntity,
  removeOutboxRow,
  type OpKind,
  type OpPayloads,
} from '@/offline/outbox';
import { LOCAL_WINDOW_MS } from '@/offline/tables';
import { computeTrends, isLocalPeriod, trendWindow } from '@/offline/trends';

import { ApiError, type ManokApi } from './api';
import { supabaseApi } from './supabase-api';
import type {
  ActuatorCommand,
  ActuatorLog,
  ActuatorState,
  AlertSettings,
  AlertWithNode,
  AmmoniaReading,
  Device,
  DeviceEvent,
  DhtReading,
  EventLogItem,
  HistoryFilter,
  House,
  NodeStatus,
  Parameter,
  Profile,
  ThresholdBand,
  TransmissionRecord,
} from './types';
import type { AlertRow, ThresholdRow } from '@/lib/database.types';

const remote = supabaseApi;
const isOnline = () => onlineManager.isOnline();
const db = () => syncEngine.db();

const PARAMETER_ORDER: Parameter[] = ['temperature', 'humidity', 'ammonia'];
const LOCATION_ORDER = ['center', 'front', 'middle', 'rear'];

function requireOnline(): void {
  if (!isOnline()) throw new ApiError(t('sync.needsInternet'), 'offline');
}

const isNetworkError = (e: unknown) => e instanceof ApiError && e.code === 'network';

async function me(): Promise<string> {
  const id = syncEngine.currentUser ?? (await remote.getSession())?.userId;
  if (!id) throw new ApiError('Please sign in again.', 'auth');
  return id;
}

/** Wait for the first download after sign-in, so a fresh install does not show empty screens. */
async function ready(): Promise<LocalDb> {
  await syncEngine.whenReady();
  return db();
}

/** History the phone has (last 7 days) is read locally; older ranges come from the server when online. */
async function localOrRemote<T>(since: string, local: () => Promise<T>, server: () => Promise<T>): Promise<T> {
  const inWindow = Date.parse(since) >= Date.now() - LOCAL_WINDOW_MS - 60 * 60_000;
  if (inWindow || !isOnline()) return local();
  try {
    return await server();
  } catch (e) {
    if (isNetworkError(e)) return local();
    throw e;
  }
}

async function withNode(local: LocalDb, alerts: AlertRow[]): Promise<AlertWithNode[]> {
  const devices = new Map((await listRecords<Device>(local, 'devices')).map((d) => [d.id, d]));
  const houses = new Map((await listRecords<House>(local, 'poultry_houses')).map((h) => [h.id, h]));
  return alerts.map((a) => {
    const d = devices.get(a.device_id);
    return {
      ...a,
      device_name: d?.device_name ?? null,
      node_location: d?.node_location ?? null,
      house_name: d ? (houses.get(d.house_id)?.name ?? null) : null,
    };
  });
}

const toBand = ({ parameter, risk_level, min_value, max_value }: ThresholdRow): ThresholdBand => ({
  parameter,
  risk_level,
  min_value,
  max_value,
});

/**
 * Queue a change: update the local copy, then (when online) send it right away.
 * Offline, or if the connection drops mid-way, the local result is returned and
 * the change is sent later by the sync engine.
 */
async function write<K extends OpKind, T>(
  kind: K,
  entity: string,
  payload: OpPayloads[K],
  readBack: (local: LocalDb, clientId: string) => Promise<T>,
  fromServer: (value: unknown) => T,
): Promise<T> {
  const local = await db();
  const clientId = uuid.v4();
  const base = await currentVersion(local, kind, payload);
  await local.transaction(async (tx) => {
    if (kind === 'send_command') {
      // Only the newest queued command per actuator matters.
      for (const older of await pendingForEntity(tx, entity)) {
        await removeOutboxRow(tx, older.client_id);
        await removePlaceholder(tx, older.client_id);
      }
    }
    await enqueue(tx, { clientId, kind, entity, payload, base, queuedAt: new Date().toISOString() });
    const row = await getOutboxRow(tx, clientId);
    if (row) await applyLocal(tx, row);
  });
  await syncEngine.refreshStatus();
  const optimistic = await readBack(local, clientId);
  if (!isOnline() || !syncEngine.currentUser) return optimistic;

  const outcome = await syncEngine.pushNow(clientId);
  switch (outcome.status) {
    case 'sent':
      return outcome.value ? fromServer(outcome.value) : optimistic;
    case 'pending':
      return optimistic;
    case 'failed':
    case 'conflict': {
      // The user is looking at the screen: tell them now instead of filing a sync issue.
      await removeOutboxRow(local, clientId);
      await syncEngine.refreshStatus();
      if (outcome.status === 'conflict') throw new ApiError(t('sync.conflictNow'), 'conflict');
      throw new ApiError(
        outcome.code === 'expired' ? t('sync.commandExpired') : outcome.error,
        outcome.code ?? undefined,
      );
    }
  }
}

async function requireRecord<T>(local: LocalDb, tbl: string, id: string): Promise<T> {
  const row = await getRecord<T>(local, tbl, id);
  if (!row) throw new ApiError(t('sync.notOnPhone'), 'missing');
  return row;
}

export const offlineApi: ManokApi = {
  // ---- auth (always the server) ------------------------------------------------
  getSession: () => remote.getSession(),
  onAuthChange: (cb) => remote.onAuthChange(cb),
  signIn: (email, password) => remote.signIn(email, password),
  signInWithGoogle: (idToken) => remote.signInWithGoogle(idToken),
  signUp: (input) => remote.signUp(input),
  verifySignupCode: (email, code) => remote.verifySignupCode(email, code),
  resendSignupConfirmation: (email) => remote.resendSignupConfirmation(email),
  async signOut() {
    await syncEngine.stop().catch(() => undefined);
    await remote.signOut();
  },
  sendPasswordResetCode: (email) => remote.sendPasswordResetCode(email),
  resetPasswordWithCode: (email, code, pw) => remote.resetPasswordWithCode(email, code, pw),

  async getMyProfile() {
    const userId = await me();
    const local = await getRecord<Profile>(await db(), 'profiles', userId);
    if (local) return local;
    return remote.getMyProfile(); // first launch: nothing downloaded yet
  },

  async setMyAvatar(jpeg) {
    requireOnline();
    const profile = await remote.setMyAvatar(jpeg);
    await storeProfile(await db(), profile);
    return profile;
  },

  updateMyProfile: async (prefs) => {
    const userId = await me();
    return write(
      'update_profile',
      'profile',
      { userId, prefs },
      (local) => requireRecord<Profile>(local, 'profiles', userId),
      (v) => v as Profile,
    );
  },

  // ---- operator ------------------------------------------------------------------
  async getHouses() {
    const houses = await listRecords<House>(await ready(), 'poultry_houses');
    return houses.sort((a, b) => a.name.localeCompare(b.name));
  },

  async getNodeStatuses() {
    const nodes = await listRecords<NodeStatus>(await ready(), 'latest_node_status');
    return nodes.sort(
      (a, b) =>
        a.house_name.localeCompare(b.house_name) ||
        LOCATION_ORDER.indexOf(a.node_location) - LOCATION_ORDER.indexOf(b.node_location),
    );
  },

  async getThresholds() {
    const rows = await listRecords<ThresholdRow>(await ready(), 'thresholds');
    return rows.sort((a, b) => PARAMETER_ORDER.indexOf(a.parameter) - PARAMETER_ORDER.indexOf(b.parameter)).map(toBand);
  },

  async getActuatorStates(deviceId) {
    return listRecords<ActuatorState>(await ready(), 'latest_actuator_state', { deviceIds: [deviceId] });
  },

  async getRecentCommands(deviceId) {
    const local = await ready();
    const recent = await listRecords<ActuatorCommand>(local, 'actuator_commands', {
      deviceIds: [deviceId],
      since: new Date(Date.now() - 10 * 60_000).toISOString(),
    });
    const queued = (await listRecords<ActuatorCommand>(local, 'actuator_commands', { deviceIds: [deviceId] })).filter(
      (c) => c.id < 0,
    );
    const all = new Map([...recent, ...queued].map((c) => [c.id, c]));
    return [...all.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  sendCommand: async (deviceId, actuator, action) => {
    const userId = await me();
    return write(
      'send_command',
      `command:${deviceId}:${actuator}`,
      { deviceId, actuator, action, userId },
      (local, clientId) => requireRecord<ActuatorCommand>(local, 'actuator_commands', `local:${clientId}`),
      (v) => v as ActuatorCommand,
    );
  },

  async getAlerts({ limit, before }) {
    const local = await ready();
    const rows = await withNode(local, await listRecords<AlertRow>(local, 'alerts', { before, order: 'desc', limit }));
    if (rows.length >= limit || !isOnline()) return rows;
    // Older than what the phone keeps: continue from the server.
    try {
      const more = await remote.getAlerts({ limit: limit - rows.length, before: rows.at(-1)?.created_at ?? before });
      return [...rows, ...more];
    } catch (e) {
      if (isNetworkError(e)) return rows;
      throw e;
    }
  },

  async getAlert(id) {
    const local = await ready();
    const row = await getRecord<AlertRow>(local, 'alerts', String(id));
    if (row) return (await withNode(local, [row]))[0];
    return isOnline() ? remote.getAlert(id) : null;
  },

  acknowledgeAlert: async (id) => {
    const userId = await me();
    await write(
      'ack_alert',
      `alert:${id}`,
      { id, userId },
      async () => undefined,
      () => undefined,
    );
  },

  async getTrends(deviceIds, parameter, period) {
    if (!isLocalPeriod(period)) {
      requireOnline();
      return remote.getTrends(deviceIds, parameter, period);
    }
    const local = await ready();
    const { start } = trendWindow(period, Date.now());
    const tbl = parameter === 'ammonia' ? 'ammonia_readings' : 'dht22_readings';
    const readings = await listRecords<DhtReading | AmmoniaReading>(local, tbl, {
      deviceIds,
      since: new Date(start).toISOString(),
    });
    return computeTrends(readings, parameter, period, Date.now());
  },

  async getEventLog(filter) {
    return localOrRemote(
      filter.since,
      async () => {
        const local = await ready();
        const q = {
          deviceIds: filter.deviceIds,
          since: filter.since,
          until: filter.until,
          order: 'desc' as const,
          limit: 200,
        };
        const [alerts, logs, events] = await Promise.all([
          listRecords<AlertRow>(local, 'alerts', q),
          listRecords<ActuatorLog>(local, 'actuator_logs', q),
          listRecords<DeviceEvent>(local, 'device_events', q),
        ]);
        const items: EventLogItem[] = [
          ...alerts.map((a) => ({
            kind: 'alert' as const,
            id: `a${a.id}`,
            at: a.created_at,
            deviceId: a.device_id,
            alert: a,
          })),
          ...logs.map((l) => ({
            kind: 'actuator' as const,
            id: `l${l.id}`,
            at: l.executed_at,
            deviceId: l.device_id,
            log: l,
          })),
          ...events.map((e) => ({
            kind: 'device' as const,
            id: `e${e.id}`,
            at: e.started_at,
            deviceId: e.device_id,
            event: e,
          })),
        ];
        return items.sort((a, b) => b.at.localeCompare(a.at));
      },
      () => remote.getEventLog(filter),
    );
  },

  registerPushToken: (token, platform, muted) => remote.registerPushToken(token, platform, muted),
  removePushToken: (token) => remote.removePushToken(token),

  // Not via write(): no one is looking at a screen when a window closes, so a
  // refused upload must stay in Sync issues instead of being dropped with an error.
  ingestBleReadings: async (deviceId, records) => {
    const local = await db();
    await local.transaction(async (tx) => {
      const clientId = uuid.v4();
      const payload = { deviceId, records };
      await enqueue(tx, {
        clientId,
        kind: 'ble_readings',
        entity: `ble:${deviceId}`,
        payload,
        base: null,
        queuedAt: new Date().toISOString(),
      });
      const row = await getOutboxRow(tx, clientId);
      if (row) await applyLocal(tx, row);
    });
    await syncEngine.refreshStatus();
    if (isOnline() && syncEngine.currentUser) await syncEngine.sync();
  },

  ingestBleSamples: async (deviceId, samples) => {
    const local = await db();
    await enqueue(local, {
      clientId: uuid.v4(),
      kind: 'ble_samples',
      entity: `samples:${deviceId}`,
      payload: { deviceId, samples },
      base: null,
      queuedAt: new Date().toISOString(),
    });
    await syncEngine.refreshStatus();
    if (isOnline() && syncEngine.currentUser) void syncEngine.upload().catch(() => undefined);
  },

  // A heartbeat only means something now; never queued.
  bleHeartbeat: async (deviceId) => {
    if (isOnline()) await remote.bleHeartbeat(deviceId);
  },

  // Access is granted on the server; the node and its house then arrive with a sync.
  claimBleNode: async (serial) => {
    requireOnline();
    const deviceId = await remote.claimBleNode(serial);
    if (syncEngine.currentUser) await syncEngine.sync().catch(() => undefined);
    return deviceId;
  },

  // ---- admin -----------------------------------------------------------------------
  // Other users' details are not stored on the phone; user management runs on the server.
  async listProfiles() {
    requireOnline();
    return remote.listProfiles();
  },
  async createUser(input) {
    requireOnline();
    return remote.createUser(input);
  },
  async updateUser(input) {
    requireOnline();
    return remote.updateUser(input);
  },
  async setUserActive(userId, isActive) {
    requireOnline();
    return remote.setUserActive(userId, isActive);
  },
  async resetUserPassword(userId, password) {
    requireOnline();
    return remote.resetUserPassword(userId, password);
  },

  async listDevices() {
    const devices = await listRecords<Device>(await ready(), 'devices');
    return devices.sort((a, b) => a.device_name.localeCompare(b.device_name));
  },

  saveHouse: async ({ id, ...fields }) => {
    const houseId = id ?? uuid.v4();
    return write(
      'save_house',
      `house:${houseId}`,
      { id: houseId, isNew: !id, fields: { ...fields } },
      (local) => requireRecord<House>(local, 'poultry_houses', houseId),
      (v) => v as House,
    );
  },

  saveDevice: async ({ id, ...fields }) => {
    const deviceId = id ?? uuid.v4();
    return write(
      'save_device',
      `device:${deviceId}`,
      { id: deviceId, isNew: !id, fields: { ...fields } },
      (local) => requireRecord<Device>(local, 'devices', deviceId),
      (v) => v as Device,
    );
  },

  async rotateDeviceKey(deviceId) {
    requireOnline(); // the server generates the key and shows it once
    return remote.rotateDeviceKey(deviceId);
  },

  saveThresholds: async (parameter, bands) => {
    const userId = await me();
    const clean = bands.map((b) => ({ risk_level: b.risk_level, min_value: b.min_value, max_value: b.max_value }));
    return write(
      'save_thresholds',
      `thresholds:${parameter}`,
      { parameter, bands: clean, userId },
      async (local) =>
        (await listRecords<ThresholdRow>(local, 'thresholds')).filter((r) => r.parameter === parameter).map(toBand),
      (v) => (v as ThresholdRow[]).map(toBand),
    );
  },

  saveCalibration: async (deviceId, input) => {
    const userId = await me();
    return write(
      'save_calibration',
      `device:${deviceId}`,
      { deviceId, fields: { ...input, calibrated_at: new Date().toISOString(), calibrated_by: userId } },
      (local) => requireRecord<Device>(local, 'devices', deviceId),
      (v) => v as Device,
    );
  },

  async getAlertSettings() {
    const local = await getRecord<AlertSettings>(await ready(), 'alert_settings', '1');
    if (local) return local;
    requireOnline();
    return remote.getAlertSettings();
  },

  saveAlertSettings: async (patch) => {
    const userId = await me();
    const { id: _id, updated_at: _u, updated_by: _b, ...rest } = patch;
    return write(
      'save_alert_settings',
      'alert_settings',
      { patch: rest, userId },
      (local) => requireRecord<AlertSettings>(local, 'alert_settings', '1'),
      (v) => v as AlertSettings,
    );
  },

  async getTransmissions(filter) {
    return localOrRemote(
      filter.since,
      async () => {
        const local = await ready();
        const q = {
          deviceIds: filter.deviceIds,
          since: filter.since,
          until: filter.until,
          order: 'desc' as const,
          limit: 500,
        };
        const [dht, nh3] = await Promise.all([
          listRecords<DhtReading>(local, 'dht22_readings', q),
          listRecords<AmmoniaReading>(local, 'ammonia_readings', q),
        ]);
        const byKey = new Map(nh3.map((a) => [`${a.device_id}|${Date.parse(a.recorded_at)}`, a]));
        return dht.map<TransmissionRecord>((d) => {
          const a = byKey.get(`${d.device_id}|${Date.parse(d.recorded_at)}`);
          return {
            device_id: d.device_id,
            recorded_at: d.recorded_at,
            received_at: d.received_at,
            temperature: d.temperature,
            humidity: d.humidity,
            dht_status: d.validation_status,
            ammonia_ppm: a?.ammonia_ppm ?? null,
            below_detection: a?.below_detection ?? false,
            ammonia_status: a?.validation_status ?? 'invalid',
          };
        });
      },
      () => remote.getTransmissions(filter),
    );
  },

  async getActuatorLogs(filter) {
    return localOrRemote(
      filter.since,
      async () => listRecords<ActuatorLog>(await ready(), 'actuator_logs', historyQuery(filter)),
      () => remote.getActuatorLogs(filter),
    );
  },

  async getDeviceEvents(filter) {
    return localOrRemote(
      filter.since,
      async () => listRecords<DeviceEvent>(await ready(), 'device_events', historyQuery(filter)),
      () => remote.getDeviceEvents(filter),
    );
  },

  async getAllAlerts(filter) {
    return localOrRemote(
      filter.since,
      async () => {
        const local = await ready();
        return withNode(local, await listRecords<AlertRow>(local, 'alerts', historyQuery(filter)));
      },
      () => remote.getAllAlerts(filter),
    );
  },

  // ---- realtime ----------------------------------------------------------------------
  // A server change triggers a download; the sync engine then tells the screens
  // which local tables changed (see useOfflineSync).
  subscribe(_onChange, onStatus) {
    return remote.subscribe(() => void syncEngine.sync(), onStatus);
  },
};

function historyQuery(filter: HistoryFilter) {
  return { deviceIds: filter.deviceIds, since: filter.since, until: filter.until, order: 'desc' as const, limit: 500 };
}
