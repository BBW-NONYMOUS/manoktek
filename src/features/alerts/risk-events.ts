/**
 * Pure pop-up logic (no React) for the risk alert dialog: which conditions
 * deserve a pop-up, in what order, and when to stay quiet.
 *
 * Two inputs feed it:
 *   - alerts   — rows in `public.alerts` (WiFi nodes send them; Bluetooth
 *                uploads raise them in `raise_ble_alerts`). These are the
 *                record: they can be acknowledged and appear in history.
 *   - live     — the latest validated reading of every node, classified with
 *                the database thresholds exactly as the dashboard does. This
 *                keeps the pop-up working while the phone has no internet
 *                (Bluetooth readings are shown before they are uploaded), and
 *                covers a sensor connected directly over Bluetooth (no
 *                registered node), whose raw samples must first agree a few
 *                times in a row (see observeSample).
 *
 * Both are tracked per condition (node + parameter) as an "episode" that
 * lasts until a reading is back in the safe range, so the same condition
 * pops up once per level — not once per source, and not every refresh.
 */
import type { AlertType, AlertWithNode, NodeLocation, NodeStatus, Profile } from '@/data/types';
import { STALE_AFTER_MS, toNodeView } from '@/features/dashboard/model';
import {
  AMMONIA_DETECTION_LIMIT_PPM,
  bandsFor,
  classifyReading,
  classifyValue,
  PARAMETERS,
  riskScore,
  type Direction,
  type Parameter,
  type RiskLevel,
  type ThresholdBand,
} from '@/shared/risk';

import { wantsAlert } from './model';

/** Unread High alerts younger than this pop up again when the app is opened. */
export const REPLAY_HIGH_MS = 12 * 60 * 60_000;
/** "Remind me later" on a High condition, when alert settings have not loaded. */
export const DEFAULT_REMIND_MINUTES = 15;
/** Raw samples in a row that must agree (alert_settings.critical_confirm_readings default). */
export const DEFAULT_SAMPLE_CONFIRM = 3;

export interface RiskEvent {
  /** One condition: `${deviceId}:${parameter}` for health alerts, else `${deviceId}:${alertType}`. */
  key: string;
  /** Saved alert(s) behind the pop-up; empty for a live reading not uploaded yet. */
  alertIds: number[];
  deviceId: string;
  alertType: AlertType;
  parameter: Parameter | null;
  level: RiskLevel;
  /** Side of the safe range (live readings); computed from the value for saved alerts. */
  direction: Direction | null;
  value: number | null;
  belowDetection: boolean;
  /** Uncalibrated ammonia test estimate from the sensor (shown as such). */
  estimated: boolean;
  isCritical: boolean;
  /** The server's text — used for sensor problems, which have no reading. */
  message: string | null;
  location: NodeLocation | null;
  houseName: string | null;
  /** When the condition was detected (alert time or reading time). */
  detectedAt: string;
}

export interface Recovery {
  key: string;
  parameter: Parameter;
  value: number | null;
  belowDetection: boolean;
  location: NodeLocation | null;
  houseName: string | null;
  at: string;
}

/** One node parameter as the dashboard sees it right now. */
export interface LiveObservation {
  key: string;
  deviceId: string;
  parameter: Parameter;
  level: RiskLevel;
  direction: Direction | null;
  value: number | null;
  belowDetection: boolean;
  estimated: boolean;
  location: NodeLocation | null;
  houseName: string | null;
  at: string;
}

interface Episode {
  level: RiskLevel;
  /** A pop-up was shown for this level (a silent start-up state is not). */
  shown: boolean;
  acknowledged: boolean;
  alertIds: number[];
  /** "Remind me later" on a High condition: pop up again after this time. */
  remindAt: number | null;
}

export interface TrackerState {
  alertsSeeded: boolean;
  liveSeeded: boolean;
  lastAlertId: number;
  episodes: Record<string, Episode>;
}

export const INITIAL_TRACKER: TrackerState = { alertsSeeded: false, liveSeeded: false, lastAlertId: 0, episodes: {} };

export interface Step {
  state: TrackerState;
  /** New pop-ups. */
  show: RiskEvent[];
  /** Saved alerts that belong to a condition already shown (acknowledge them together). */
  attached: { key: string; alertId: number }[];
  /** Conditions back in the safe range. */
  recovered: Recovery[];
}

type Prefs = Pick<Profile, 'notify_moderate' | 'notify_device'> | null;

export function eventKey(deviceId: string, alertType: AlertType, parameter: Parameter | null): string {
  return alertType === 'health' && parameter ? `${deviceId}:${parameter}` : `${deviceId}:${alertType}`;
}

const higher = (a: RiskLevel, b: RiskLevel) => (riskScore(a) >= riskScore(b) ? a : b);

/**
 * Fresh, validated readings of every node. Stale or missing values are left
 * out: they neither raise nor clear anything (no made-up events).
 */
export function observeNodes(
  nodes: readonly NodeStatus[],
  thresholds: readonly ThresholdBand[],
  now: number,
): LiveObservation[] {
  if (thresholds.length === 0) return [];
  const out: LiveObservation[] = [];
  for (const node of nodes) {
    const { classification } = toNodeView(node, thresholds, now);
    for (const parameter of PARAMETERS) {
      const risk = classification[parameter];
      const at = parameter === 'ammonia' ? node.ammonia_recorded_at : node.dht_recorded_at;
      if (risk.level === null || !at || now - new Date(at).getTime() > STALE_AFTER_MS) continue;
      out.push({
        key: eventKey(node.device_id, 'health', parameter),
        deviceId: node.device_id,
        parameter,
        level: risk.level,
        direction: risk.direction,
        value: risk.value,
        belowDetection: parameter === 'ammonia' && node.ammonia_below_detection,
        estimated: false,
        location: node.node_location,
        houseName: node.house_name,
        at,
      });
    }
  }
  return out;
}

/** Per parameter: the level of the latest samples, how many agreed in a row, and the confirmed level. */
export type SampleStreaks = Partial<
  Record<Parameter, { level: RiskLevel; count: number; confirmed: RiskLevel | null }>
>;

interface DirectSample {
  temperature: number;
  humidity: number;
  ammonia: number;
  ammoniaEstimated?: boolean;
}

const finite = (v: number) => (Number.isFinite(v) ? v : null);

/**
 * One raw sample from a sensor connected directly over Bluetooth, classified
 * like the dashboard's live cards. A level only counts once `confirm` samples
 * in a row agree, so one odd sample (or a value hovering on a limit) neither
 * pops up nor clears anything. Read failures are skipped.
 */
export function observeSample(
  streaks: SampleStreaks,
  sample: DirectSample,
  at: string,
  thresholds: readonly ThresholdBand[],
  { deviceId, label, confirm }: { deviceId: string; label: string | null; confirm: number },
): { streaks: SampleStreaks; observations: LiveObservation[] } {
  const ammonia = finite(sample.ammonia);
  const belowDetection = ammonia !== null && ammonia < AMMONIA_DETECTION_LIMIT_PPM;
  const c = classifyReading(
    {
      temperature: finite(sample.temperature),
      humidity: finite(sample.humidity),
      ammonia,
      ammoniaBelowDetection: belowDetection,
    },
    thresholds,
  );
  const next: SampleStreaks = { ...streaks };
  const observations: LiveObservation[] = [];
  for (const parameter of PARAMETERS) {
    const risk = c[parameter];
    if (risk.level === null) continue;
    const prev = next[parameter];
    const count = prev?.level === risk.level ? prev.count + 1 : 1;
    const confirmed = count >= confirm ? risk.level : (prev?.confirmed ?? null);
    next[parameter] = { level: risk.level, count, confirmed };
    if (confirmed !== risk.level) continue;
    observations.push({
      key: `${deviceId}:${parameter}`,
      deviceId,
      parameter,
      level: risk.level,
      direction: risk.direction,
      value: risk.value,
      belowDetection: parameter === 'ammonia' && belowDetection,
      estimated: parameter === 'ammonia' && !!sample.ammoniaEstimated,
      location: null,
      houseName: label,
      at,
    });
  }
  return { streaks: next, observations };
}

function liveEvent(o: LiveObservation, alertIds: number[]): RiskEvent {
  return {
    key: o.key,
    alertIds,
    deviceId: o.deviceId,
    alertType: 'health',
    parameter: o.parameter,
    level: o.level,
    direction: o.direction,
    value: o.value,
    belowDetection: o.belowDetection,
    estimated: o.estimated,
    isCritical: false,
    message: null,
    location: o.location,
    houseName: o.houseName,
    detectedAt: o.at,
  };
}

/**
 * Live readings: pop up when a condition starts or gets worse; tell the user
 * when it is back to normal. On the first pass (app start) only High pops up —
 * a Moderate condition is already on the dashboard and is tracked silently.
 */
export function applyLive(
  state: TrackerState,
  observations: readonly LiveObservation[],
  { profile, now }: { profile: Prefs; now: number },
): Step {
  const episodes = { ...state.episodes };
  const show: RiskEvent[] = [];
  const recovered: Recovery[] = [];

  for (const o of observations) {
    const ep = episodes[o.key];
    if (o.level === 'low') {
      if (ep) {
        delete episodes[o.key];
        if (state.liveSeeded && ep.shown) {
          recovered.push({
            key: o.key,
            parameter: o.parameter,
            value: o.value,
            belowDetection: o.belowDetection,
            location: o.location,
            houseName: o.houseName,
            at: o.at,
          });
        }
      }
      continue;
    }
    if (!wantsAlert(profile, { risk_level: o.level, alert_type: 'health' })) continue;

    if (!ep || riskScore(o.level) > riskScore(ep.level)) {
      const pop = state.liveSeeded || o.level === 'high';
      episodes[o.key] = {
        level: o.level,
        shown: pop,
        acknowledged: false,
        alertIds: ep?.alertIds ?? [],
        remindAt: null,
      };
      if (pop) show.push(liveEvent(o, ep?.alertIds ?? []));
    } else if (o.level === 'high' && !ep.acknowledged && ep.remindAt !== null && ep.remindAt <= now) {
      episodes[o.key] = { ...ep, shown: true, remindAt: null };
      show.push(liveEvent(o, ep.alertIds));
    }
  }

  return { state: { ...state, liveSeeded: true, episodes }, show, attached: [], recovered };
}

function alertEvent(a: AlertWithNode): RiskEvent {
  return {
    key: eventKey(a.device_id, a.alert_type, a.parameter),
    alertIds: [a.id],
    deviceId: a.device_id,
    alertType: a.alert_type,
    parameter: a.parameter,
    level: a.risk_level,
    direction: null,
    value: a.observed_value,
    belowDetection: false,
    estimated: false,
    isCritical: a.is_critical,
    message: a.message,
    location: a.node_location,
    houseName: a.house_name,
    detectedAt: a.created_at,
  };
}

/**
 * Saved alerts: pop up for each new unread one the user wants (Settings ›
 * Notification), unless the same condition already popped up at this level.
 * On the first pass (app start) only unread High alerts from the last
 * REPLAY_HIGH_MS come back, so a postponed danger is not forgotten.
 */
export function applyAlerts(
  state: TrackerState,
  alerts: readonly AlertWithNode[],
  { profile, now }: { profile: Prefs; now: number },
): Step {
  const top = alerts.reduce((max, a) => Math.max(max, a.id), 0);
  const candidates = alerts
    .filter(
      (a) =>
        a.status === 'unread' &&
        a.alert_type !== 'actuator' &&
        wantsAlert(profile, a) &&
        (state.alertsSeeded
          ? a.id > state.lastAlertId
          : a.risk_level === 'high' && now - new Date(a.created_at).getTime() < REPLAY_HIGH_MS),
    )
    .sort((a, b) => a.id - b.id);

  const episodes = { ...state.episodes };
  const show: RiskEvent[] = [];
  const attached: Step['attached'] = [];

  for (const a of candidates) {
    const event = alertEvent(a);
    if (a.alert_type === 'health' && a.parameter) {
      const ep = episodes[event.key];
      if (ep?.shown && riskScore(ep.level) >= riskScore(a.risk_level)) {
        episodes[event.key] = { ...ep, alertIds: [...ep.alertIds, a.id] };
        attached.push({ key: event.key, alertId: a.id });
        continue;
      }
      event.alertIds = [...(ep?.alertIds ?? []), a.id];
      episodes[event.key] = {
        level: ep ? higher(ep.level, a.risk_level) : a.risk_level,
        shown: true,
        acknowledged: false,
        alertIds: event.alertIds,
        remindAt: null,
      };
    }
    show.push(event);
  }

  return {
    state: { ...state, alertsSeeded: true, lastAlertId: Math.max(state.lastAlertId, top), episodes },
    show,
    attached,
    recovered: [],
  };
}

/** "I Understand": no reminders for this condition until it gets worse. */
export function acknowledgeEpisode(state: TrackerState, key: string): TrackerState {
  const ep = state.episodes[key];
  if (!ep) return state;
  return { ...state, episodes: { ...state.episodes, [key]: { ...ep, acknowledged: true, remindAt: null } } };
}

/** Alerts acknowledged anywhere (Alerts screen, another phone) also stop reminders. */
export function acknowledgeSeen(state: TrackerState, acknowledgedIds: ReadonlySet<number>): TrackerState {
  let next = state;
  for (const [key, ep] of Object.entries(state.episodes)) {
    if (!ep.acknowledged && ep.alertIds.length > 0 && ep.alertIds.every((id) => acknowledgedIds.has(id))) {
      next = acknowledgeEpisode(next, key);
    }
  }
  return next;
}

/** "Remind me later": a High condition pops up again after `minutes` if it is still High. */
export function postponeEpisode(state: TrackerState, key: string, now: number, minutes: number): TrackerState {
  const ep = state.episodes[key];
  if (!ep || ep.level !== 'high' || ep.acknowledged) return state;
  return { ...state, episodes: { ...state.episodes, [key]: { ...ep, remindAt: now + minutes * 60_000 } } };
}

/**
 * Add pop-ups to the waiting list: one per condition (the worse one wins and
 * keeps every saved alert id), the most serious first, then the newest.
 * The first item is the one on screen, so a High alert is never stuck
 * behind a Moderate one.
 */
export function enqueue(queue: readonly RiskEvent[], incoming: readonly RiskEvent[]): RiskEvent[] {
  const byKey = new Map(queue.map((e) => [e.key, e]));
  for (const e of incoming) {
    const old = byKey.get(e.key);
    if (!old) {
      byKey.set(e.key, e);
      continue;
    }
    const keep = riskScore(e.level) >= riskScore(old.level) ? e : old;
    byKey.set(e.key, { ...keep, alertIds: [...new Set([...old.alertIds, ...e.alertIds])] });
  }
  return [...byKey.values()].sort(
    (a, b) =>
      riskScore(b.level) - riskScore(a.level) ||
      Number(b.isCritical) - Number(a.isCritical) ||
      new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime(),
  );
}

export function attachAlerts(queue: readonly RiskEvent[], attached: Step['attached']): RiskEvent[] {
  if (attached.length === 0) return [...queue];
  return queue.map((e) => {
    const ids = attached.filter((x) => x.key === e.key).map((x) => x.alertId);
    return ids.length ? { ...e, alertIds: [...new Set([...e.alertIds, ...ids])] } : e;
  });
}

export interface EventAdvice {
  /** i18n key for what happened ("Too hot"), or null to show the server message. */
  issueKey: string | null;
  /** i18n key for what to do, or null when there is no specific advice. */
  actionKey: string | null;
  direction: Direction | null;
  /** Where the alert's risk level starts, e.g. above 35 °C. */
  limit: { side: 'above' | 'below'; value: number } | null;
}

/** Plain-language advice for an alert, from the same keys as the dashboard. */
export function adviceForEvent(
  e: Pick<RiskEvent, 'alertType' | 'parameter' | 'level' | 'direction' | 'value'>,
  thresholds: readonly ThresholdBand[],
): EventAdvice {
  if (e.alertType === 'conflict') {
    return { issueKey: 'issue.conflict', actionKey: 'action.conflict', direction: null, limit: null };
  }
  if (e.alertType !== 'health' || !e.parameter) {
    return { issueKey: null, actionKey: null, direction: null, limit: null };
  }
  const bands = bandsFor(e.parameter, thresholds);
  let direction = e.direction;
  if ((direction === null || direction === 'ok') && e.value !== null && bands.length) {
    direction = classifyValue(e.value, bands).direction;
  }
  // A saved alert whose value is safe under today's thresholds: describe it as the
  // alert was raised (above the safe range), as the alert detail screen always has.
  const side: 'high' | 'low' = direction === 'low' ? 'low' : 'high';
  if (e.level === 'low') {
    return { issueKey: `issue.${e.parameter}.ok`, actionKey: 'action.allGood', direction, limit: null };
  }

  const safe = bands.find((b) => b.risk_level === 'low');
  let limit: EventAdvice['limit'] = null;
  if (safe) {
    const band = bands.find(
      (b) =>
        b.risk_level === e.level &&
        (side === 'high'
          ? b.min_value !== null && (safe.max_value === null || b.min_value >= safe.max_value)
          : b.max_value !== null && (safe.min_value === null || b.max_value <= safe.min_value)),
    );
    if (band) {
      limit = side === 'high' ? { side: 'above', value: band.min_value! } : { side: 'below', value: band.max_value! };
    }
  }
  const hasAdvice = !(e.parameter === 'ammonia' && side === 'low');
  return {
    issueKey: direction === null ? null : `issue.${e.parameter}.${side}`,
    actionKey: hasAdvice ? `action.${e.parameter}.${side}.${e.level}` : null,
    direction,
    limit,
  };
}
