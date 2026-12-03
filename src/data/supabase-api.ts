import { FunctionsHttpError, type PostgrestError, type RealtimeChannel } from '@supabase/supabase-js';

import type { Json } from '@/lib/database.types';
import { AVATAR_BUCKET } from '@/lib/avatar';
import { requireSupabase, supabase } from '@/lib/supabase';
import { EMAIL_VERIFICATION_REDIRECT } from '@/features/auth/email-verification';

import { ApiError, type AuthSession, type ManokApi } from './api';
import type {
  AlertWithNode,
  ChangeSource,
  EventLogItem,
  HistoryFilter,
  NodeStatus,
  Profile,
  TransmissionRecord,
} from './types';

const NODE_STATUS_COLUMNS =
  'device_id, device_name, house_id, house_name, node_location, status, last_seen, assigned_user_id, temperature, humidity, dht_recorded_at, ammonia_ppm, ammonia_below_detection, ammonia_recorded_at, dht_latest_status, ammonia_latest_status, last_event_type, last_event_at';

const ALERT_WITH_NODE = '*, devices(device_name, node_location, poultry_houses(name))';

/** Map Postgres/PostgREST errors to plain-language messages. */
function fail(
  error: PostgrestError | Error | null | undefined,
  fallback = 'Something went wrong. Please try again.',
): never {
  if (!error) throw new ApiError(fallback);
  const code = 'code' in error ? (error.code as string | undefined) : undefined;
  if (code === '42501') throw new ApiError('You do not have permission to do this.', code);
  // P0001 / 22023 come from our own triggers/RPCs and are already human-readable.
  if (code === 'P0001' || code === '22023' || code === 'P0002') throw new ApiError(error.message, code);
  if (/Failed to fetch|Network request failed/i.test(error.message)) {
    throw new ApiError('No internet connection. Showing the last saved data.', 'network');
  }
  throw new ApiError(error.message || fallback, code);
}

type AlertJoinRow = Omit<AlertWithNode, 'node_location' | 'device_name' | 'house_name'> & {
  devices: {
    device_name: string;
    node_location: AlertWithNode['node_location'];
    poultry_houses: { name: string } | null;
  } | null;
};

function flattenAlert(row: AlertJoinRow): AlertWithNode {
  const { devices, ...rest } = row;
  return {
    ...rest,
    device_name: devices?.device_name ?? null,
    node_location: devices?.node_location ?? null,
    house_name: devices?.poultry_houses?.name ?? null,
  };
}

async function invokeAdmin<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await requireSupabase().functions.invoke('admin-users', { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new ApiError(payload?.error ?? 'The request was rejected.');
    }
    fail(error);
  }
  return data as T;
}

function applyRange<
  Q extends { gte: (c: string, v: string) => Q; lte: (c: string, v: string) => Q; in: (c: string, v: string[]) => Q },
>(q: Q, column: string, f: HistoryFilter): Q {
  let out = q.in('device_id', f.deviceIds).gte(column, f.since);
  if (f.until) out = out.lte(column, f.until);
  return out;
}

let recoveringPassword = false;

const REALTIME_TABLES: [string, ChangeSource][] = [
  ['dht22_readings', 'readings'],
  ['ammonia_readings', 'readings'],
  ['alerts', 'alerts'],
  ['devices', 'devices'],
  ['actuator_logs', 'actuator_logs'],
  ['actuator_commands', 'actuator_commands'],
  ['device_events', 'device_events'],
];

export const supabaseApi: ManokApi = {
  // ---- auth --------------------------------------------------------------
  async getSession() {
    if (!supabase) return null;
    const { data } = await requireSupabase().auth.getSession();
    const user = data.session?.user;
    return user ? { userId: user.id, email: user.email ?? '' } : null;
  },

  onAuthChange(cb) {
    if (!supabase) return () => {};
    const { data } = requireSupabase().auth.onAuthStateChange((_event, session) => {
      if (recoveringPassword) return; // temporary session used only to set a new password
      const user = session?.user;
      cb(user ? ({ userId: user.id, email: user.email ?? '' } satisfies AuthSession) : null);
    });
    return () => data.subscription.unsubscribe();
  },

  async signIn(email, password) {
    const { error } = await requireSupabase().auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      if (/banned/i.test(error.message)) {
        throw new ApiError('This account has been deactivated. Please contact your administrator.', 'inactive');
      }
      if (/invalid login credentials/i.test(error.message)) {
        throw new ApiError('Wrong email or password.', 'credentials');
      }
      if (error.code === 'email_not_confirmed' || /email not confirmed/i.test(error.message)) {
        throw new ApiError('Your email is not confirmed yet.', 'unconfirmed');
      }
      fail(error);
    }
  },

  async signInWithGoogle(idToken) {
    const { error } = await requireSupabase().auth.signInWithIdToken({ provider: 'google', token: idToken });
    if (error) {
      if (/banned/i.test(error.message)) {
        throw new ApiError('This account has been deactivated. Please contact your administrator.', 'inactive');
      }
      if (/provider is not enabled|unsupported provider/i.test(error.message)) {
        throw new ApiError(
          'Google sign-in is not turned on for this server yet. Please log in with your email and password.',
          'google_disabled',
        );
      }
      if (/audience|nonce/i.test(error.message)) {
        throw new ApiError(
          'Google sign-in is not set up correctly on the server (client ID or nonce setting). Please contact your administrator.',
          'google_config',
        );
      }
      if (/signups? not allowed|signup is disabled/i.test(error.message)) {
        throw new ApiError(
          'Sign up is turned off on this server. Please ask your administrator for an account.',
          'disabled',
        );
      }
      fail(error);
    }
  },

  async signUp({ username, email, contact_number, password }) {
    // The role is never taken from user metadata (see handle_new_user), so a
    // self-registered account is always an Operator with no sensors assigned.
    const { error } = await requireSupabase().auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: EMAIL_VERIFICATION_REDIRECT,
        data: { username: username.trim(), contact_number },
      },
    });
    if (error) {
      if (/already registered|already exists/i.test(error.message)) {
        throw new ApiError('An account with this email already exists. Please log in.', 'exists');
      }
      if (/database error saving new user/i.test(error.message)) {
        throw new ApiError('That username is already taken. Please choose another.', 'username');
      }
      if (/signups? not allowed|signup is disabled/i.test(error.message)) {
        throw new ApiError(
          'Sign up is turned off on this server. Please ask your administrator for an account.',
          'disabled',
        );
      }
      fail(error);
    }
  },

  async verifySignupCode(email, code) {
    const { error } = await requireSupabase().auth.verifyOtp({
      email: email.trim(),
      token: code.trim(),
      type: 'signup',
    });
    if (error) {
      if (/network|fetch/i.test(error.message)) fail(error);
      throw new ApiError('That code is wrong or has expired. Tap "Resend email" to get a new one.', 'otp');
    }
  },

  async resendSignupConfirmation(email) {
    const { error } = await requireSupabase().auth.resend({
      type: 'signup',
      email: email.trim(),
      options: { emailRedirectTo: EMAIL_VERIFICATION_REDIRECT },
    });
    if (error) {
      if (/rate limit|only request this after/i.test(error.message)) {
        throw new ApiError('Please wait a minute before asking for another email.', 'rate_limit');
      }
      fail(error);
    }
  },

  async signOut() {
    await requireSupabase().auth.signOut();
  },

  async sendPasswordResetCode(email) {
    const { error } = await requireSupabase().auth.resetPasswordForEmail(email.trim());
    if (error) fail(error);
  },

  async resetPasswordWithCode(email, code, newPassword) {
    const sb = requireSupabase();
    // Verifying the code creates a session; keep it invisible to the app (no
    // jump to the dashboard) and end it once the password is changed.
    recoveringPassword = true;
    try {
      const { error } = await sb.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'recovery' });
      if (error) throw new ApiError('That code is wrong or has expired. Request a new one.', 'otp');
      const { error: updErr } = await sb.auth.updateUser({ password: newPassword });
      if (updErr) fail(updErr);
    } finally {
      await sb.auth.signOut().catch(() => undefined);
      recoveringPassword = false;
    }
  },

  async getMyProfile() {
    const sb = requireSupabase();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) throw new ApiError('Please sign in again.', 'auth');
    const { data, error } = await sb.from('profiles').select('*').eq('id', auth.user.id).single();
    if (error) fail(error);
    return data as Profile;
  },

  async setMyAvatar(jpeg) {
    const sb = requireSupabase();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) throw new ApiError('Please sign in again.', 'auth');
    const bucket = sb.storage.from(AVATAR_BUCKET);
    // A new name per upload, so phones never show a cached old photo.
    const path = jpeg ? `${auth.user.id}/avatar-${Date.now()}.jpg` : null;
    if (jpeg && path) {
      const { error } = await bucket.upload(path, jpeg, { contentType: 'image/jpeg', upsert: false });
      if (error) throw new ApiError(error.message, 'upload');
    }
    const { data, error } = await sb.rpc('set_my_avatar', { p_path: path });
    if (error) fail(error);
    // Tidy up earlier photos (best effort — a leftover file is harmless).
    const { data: files } = await bucket.list(auth.user.id);
    const old = (files ?? []).map((f) => `${auth.user.id}/${f.name}`).filter((p) => p !== path);
    if (old.length) await bucket.remove(old).catch(() => undefined);
    return data as Profile;
  },

  async updateMyProfile(prefs) {
    const sb = requireSupabase();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) throw new ApiError('Please sign in again.', 'auth');
    const { data, error } = await sb.from('profiles').update(prefs).eq('id', auth.user.id).select('*').single();
    if (error) fail(error);
    return data as Profile;
  },

  // ---- operator ----------------------------------------------------------
  async getHouses() {
    const { data, error } = await requireSupabase().from('poultry_houses').select('*').order('name');
    if (error) fail(error);
    return data ?? [];
  },

  async getNodeStatuses() {
    const { data, error } = await requireSupabase()
      .from('latest_node_status')
      .select(NODE_STATUS_COLUMNS)
      .order('house_name')
      .order('node_location');
    if (error) fail(error);
    return (data ?? []) as NodeStatus[];
  },

  async getThresholds() {
    const { data, error } = await requireSupabase()
      .from('thresholds')
      .select('parameter, risk_level, min_value, max_value')
      .order('parameter');
    if (error) fail(error);
    return data ?? [];
  },

  async getActuatorStates(deviceId) {
    const { data, error } = await requireSupabase().from('latest_actuator_state').select('*').eq('device_id', deviceId);
    if (error) fail(error);
    return data ?? [];
  },

  async getRecentCommands(deviceId) {
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    const { data, error } = await requireSupabase()
      .from('actuator_commands')
      .select('*')
      .eq('device_id', deviceId)
      .gte('created_at', since)
      .order('created_at', { ascending: false });
    if (error) fail(error);
    return data ?? [];
  },

  async sendCommand(deviceId, actuator, action) {
    const { data, error } = await requireSupabase()
      .from('actuator_commands')
      .insert({ device_id: deviceId, actuator_type: actuator, action })
      .select('*')
      .single();
    if (error) fail(error);
    return data;
  },

  async getAlerts({ limit, before }) {
    let q = requireSupabase()
      .from('alerts')
      .select(ALERT_WITH_NODE)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (before) q = q.lt('created_at', before);
    const { data, error } = await q;
    if (error) fail(error);
    return ((data ?? []) as unknown as AlertJoinRow[]).map(flattenAlert);
  },

  async getAlert(id) {
    const { data, error } = await requireSupabase().from('alerts').select(ALERT_WITH_NODE).eq('id', id).maybeSingle();
    if (error) fail(error);
    return data ? flattenAlert(data as unknown as AlertJoinRow) : null;
  },

  async acknowledgeAlert(id) {
    const { error } = await requireSupabase().from('alerts').update({ status: 'acknowledged' }).eq('id', id);
    if (error) fail(error);
  },

  async getTrends(deviceIds, parameter, period) {
    const { data, error } = await requireSupabase().rpc('get_trends', {
      p_device_ids: deviceIds,
      p_parameter: parameter,
      p_period: period,
    });
    if (error) fail(error);
    return data ?? [];
  },

  async getEventLog(filter) {
    const sb = requireSupabase();
    const [alerts, logs, events] = await Promise.all([
      applyRange(sb.from('alerts').select('*'), 'created_at', filter)
        .order('created_at', { ascending: false })
        .limit(200),
      applyRange(sb.from('actuator_logs').select('*'), 'executed_at', filter)
        .order('executed_at', { ascending: false })
        .limit(200),
      applyRange(sb.from('device_events').select('*'), 'started_at', filter)
        .order('started_at', { ascending: false })
        .limit(200),
    ]);
    if (alerts.error) fail(alerts.error);
    if (logs.error) fail(logs.error);
    if (events.error) fail(events.error);
    const items: EventLogItem[] = [
      ...(alerts.data ?? []).map((a) => ({
        kind: 'alert' as const,
        id: `a${a.id}`,
        at: a.created_at,
        deviceId: a.device_id,
        alert: a,
      })),
      ...(logs.data ?? []).map((l) => ({
        kind: 'actuator' as const,
        id: `l${l.id}`,
        at: l.executed_at,
        deviceId: l.device_id,
        log: l,
      })),
      ...(events.data ?? []).map((e) => ({
        kind: 'device' as const,
        id: `e${e.id}`,
        at: e.started_at,
        deviceId: e.device_id,
        event: e,
      })),
    ];
    return items.sort((a, b) => b.at.localeCompare(a.at));
  },

  async registerPushToken(token, platform, muted = false) {
    const { error } = await requireSupabase().rpc('register_push_token', {
      p_token: token,
      p_platform: platform,
      p_muted: muted,
    });
    if (error) fail(error);
  },

  async removePushToken(token) {
    await requireSupabase().from('push_tokens').delete().eq('expo_push_token', token);
  },

  async ingestBleReadings(deviceId, records) {
    const { error } = await requireSupabase().rpc('ingest_ble_readings', {
      p_device_id: deviceId,
      p_records: records as unknown as Json,
    });
    if (error) fail(error);
  },

  async ingestBleSamples(deviceId, samples) {
    const { error } = await requireSupabase().rpc('ingest_ble_samples', {
      p_device_id: deviceId,
      p_samples: samples as unknown as Json,
    });
    if (error) fail(error);
  },

  async bleHeartbeat(deviceId) {
    const { error } = await requireSupabase().rpc('ble_heartbeat', { p_device_id: deviceId });
    if (error) fail(error);
  },

  async claimBleNode(serial) {
    const { data, error } = await requireSupabase().rpc('claim_ble_node', { p_serial: serial });
    if (error) fail(error);
    return data as string;
  },

  // ---- admin -------------------------------------------------------------
  async listProfiles() {
    const { data, error } = await requireSupabase().from('profiles').select('*').order('role').order('username');
    if (error) fail(error);
    return data ?? [];
  },

  async createUser(input) {
    const res = await invokeAdmin<{ profile: Profile }>({ action: 'create', ...input });
    return res.profile;
  },

  async updateUser(input) {
    const res = await invokeAdmin<{ profile: Profile }>({ action: 'update', ...input });
    return res.profile;
  },

  async setUserActive(userId, isActive) {
    const res = await invokeAdmin<{ profile: Profile }>({ action: 'set_active', user_id: userId, is_active: isActive });
    return res.profile;
  },

  async resetUserPassword(userId, password) {
    await invokeAdmin({ action: 'reset_password', user_id: userId, password });
  },

  async listDevices() {
    const { data, error } = await requireSupabase().from('devices').select('*').order('device_name');
    if (error) fail(error);
    return data ?? [];
  },

  async saveHouse({ id, ...input }) {
    const sb = requireSupabase();
    const { data, error } = id
      ? await sb.from('poultry_houses').update(input).eq('id', id).select('*').single()
      : await sb.from('poultry_houses').insert(input).select('*').single();
    if (error) fail(error);
    return data;
  },

  async saveDevice({ id, ...input }) {
    const sb = requireSupabase();
    const { data, error } = id
      ? await sb.from('devices').update(input).eq('id', id).select('*').single()
      : await sb.from('devices').insert(input).select('*').single();
    if (error) {
      if (error.code === '23505') {
        throw new ApiError('That device name, serial key id, or position in this house is already used.', error.code);
      }
      fail(error);
    }
    return data;
  },

  async rotateDeviceKey(deviceId) {
    const { data, error } = await requireSupabase().rpc('rotate_device_key', { p_device_id: deviceId });
    if (error) fail(error);
    return data as string;
  },

  async saveThresholds(parameter, bands) {
    const { data, error } = await requireSupabase().rpc('replace_thresholds', {
      p_parameter: parameter,
      p_bands: bands.map((b) => ({ risk_level: b.risk_level, min_value: b.min_value, max_value: b.max_value })) as Json,
    });
    if (error) fail(error);
    return (data ?? []).map(({ parameter: p, risk_level, min_value, max_value }) => ({
      parameter: p,
      risk_level,
      min_value,
      max_value,
    }));
  },

  async saveCalibration(deviceId, input) {
    const sb = requireSupabase();
    const { data: auth } = await sb.auth.getUser();
    const { data, error } = await sb
      .from('devices')
      .update({ ...input, calibrated_at: new Date().toISOString(), calibrated_by: auth.user?.id ?? null })
      .eq('id', deviceId)
      .select('*')
      .single();
    if (error) fail(error);
    return data;
  },

  async getAlertSettings() {
    const { data, error } = await requireSupabase().from('alert_settings').select('*').eq('id', 1).single();
    if (error) fail(error);
    return data;
  },

  async saveAlertSettings(patch) {
    const sb = requireSupabase();
    const { data: auth } = await sb.auth.getUser();
    const { id: _id, updated_at: _u, ...rest } = patch;
    const { data, error } = await sb
      .from('alert_settings')
      .update({ ...rest, updated_by: auth.user?.id ?? null })
      .eq('id', 1)
      .select('*')
      .single();
    if (error) fail(error);
    return data;
  },

  async getTransmissions(filter) {
    const sb = requireSupabase();
    const [dht, nh3] = await Promise.all([
      applyRange(sb.from('dht22_readings').select('*'), 'recorded_at', filter)
        .order('recorded_at', { ascending: false })
        .limit(500),
      applyRange(sb.from('ammonia_readings').select('*'), 'recorded_at', filter)
        .order('recorded_at', { ascending: false })
        .limit(500),
    ]);
    if (dht.error) fail(dht.error);
    if (nh3.error) fail(nh3.error);
    const byKey = new Map((nh3.data ?? []).map((a) => [`${a.device_id}|${a.recorded_at}`, a]));
    return (dht.data ?? []).map<TransmissionRecord>((d) => {
      const a = byKey.get(`${d.device_id}|${d.recorded_at}`);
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

  async getActuatorLogs(filter) {
    const { data, error } = await applyRange(requireSupabase().from('actuator_logs').select('*'), 'executed_at', filter)
      .order('executed_at', { ascending: false })
      .limit(500);
    if (error) fail(error);
    return data ?? [];
  },

  async getDeviceEvents(filter) {
    const { data, error } = await applyRange(requireSupabase().from('device_events').select('*'), 'started_at', filter)
      .order('started_at', { ascending: false })
      .limit(500);
    if (error) fail(error);
    return data ?? [];
  },

  async getAllAlerts(filter) {
    const { data, error } = await applyRange(
      requireSupabase().from('alerts').select(ALERT_WITH_NODE),
      'created_at',
      filter,
    )
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) fail(error);
    return ((data ?? []) as unknown as AlertJoinRow[]).map(flattenAlert);
  },

  // ---- realtime ----------------------------------------------------------
  subscribe(onChange, onStatus) {
    if (!supabase) {
      onStatus?.(false);
      return () => {};
    }
    const sb = requireSupabase();
    let channel: RealtimeChannel | null = null;
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Resubscribe with exponential backoff (1 s → 30 s) when the socket drops.
    const connect = () => {
      const ch = sb.channel(`manoktek-live-${Date.now()}`);
      channel = ch;
      for (const [table, source] of REALTIME_TABLES) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => onChange(source));
      }
      ch.subscribe((status) => {
        if (ch !== channel || stopped) return;
        if (status === 'SUBSCRIBED') {
          attempt = 0;
          onStatus?.(true);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          onStatus?.(false);
          channel = null;
          void sb.removeChannel(ch);
          const delay = Math.min(30_000, 1000 * 2 ** attempt++);
          timer = setTimeout(connect, delay);
        }
      });
    };

    connect();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (channel) void sb.removeChannel(channel);
      channel = null;
    };
  },
};
