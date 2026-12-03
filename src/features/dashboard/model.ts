/**
 * Pure dashboard logic (no React) — turns node status rows + thresholds into
 * what the Home screen shows. Kept out of components so it is unit-tested.
 */
import type { DeviceHealth } from '@/components/StatusChip';
import type { NodeLocation, NodeStatus } from '@/data/types';
import {
  AMMONIA_DETECTION_LIMIT_PPM,
  aggregateHouseRisk,
  classifyReading,
  riskScore,
  type Parameter,
  type ParameterRisk,
  type ReadingClassification,
  type RiskLevel,
  type ThresholdBand,
} from '@/shared/risk';

/** A reading older than this is flagged as stale on the card. */
export const STALE_AFTER_MS = 15 * 60_000;
const SYNC_WINDOW_MS = 5 * 60_000;

const LOCATION_ORDER: Record<NodeLocation, number> = { front: 0, center: 1, middle: 2, rear: 3 };

export interface NodeView {
  node: NodeStatus;
  classification: ReadingClassification;
  health: DeviceHealth;
  /** Most recent validated record time for this node */
  readingAt: string | null;
  stale: boolean;
}

export function deviceHealth(node: NodeStatus, now = Date.now()): DeviceHealth {
  if (node.status === 'offline') return 'offline';
  const bad = (s: NodeStatus['dht_latest_status']) => s !== null && s !== 'valid';
  if (bad(node.dht_latest_status) || bad(node.ammonia_latest_status)) return 'fault';
  const evtAge = node.last_event_at ? now - new Date(node.last_event_at).getTime() : Infinity;
  if (node.last_event_type === 'sync_failed' && evtAge < 30 * 60_000) return 'syncFailed';
  if (node.last_event_type === 'reconnected' && evtAge < SYNC_WINDOW_MS) return 'syncing';
  return 'online';
}

export function toNodeView(node: NodeStatus, thresholds: readonly ThresholdBand[], now = Date.now()): NodeView {
  const classification = classifyReading(
    {
      temperature: node.temperature,
      humidity: node.humidity,
      ammonia: node.ammonia_ppm,
      ammoniaBelowDetection: node.ammonia_below_detection,
    },
    thresholds,
  );
  const times = [node.dht_recorded_at, node.ammonia_recorded_at].filter((t): t is string => !!t).sort();
  const readingAt = times.length ? times[times.length - 1] : null;
  return {
    node,
    classification,
    health: deviceHealth(node, now),
    readingAt,
    stale: !readingAt || now - new Date(readingAt).getTime() > STALE_AFTER_MS,
  };
}

/** A live Bluetooth sample older than this is not shown on the cards. */
export const LIVE_SAMPLE_MAX_AGE_MS = 60_000;

/** Latest raw values from the sensor; NaN = that sensor failed to read. */
export interface LiveSample {
  temperature: number;
  humidity: number;
  ammonia: number;
}

/**
 * Validated 5-minute records need most of a window, so right after connecting
 * (or after an incomplete window) the node has no current record although the
 * sensor is sending. Until a current record exists, show the live sample for
 * the values that are missing or stale. Current records are never replaced.
 */
export function withLiveSample(
  view: NodeView,
  sample: LiveSample,
  sampleAt: number,
  thresholds: readonly ThresholdBand[],
  now = Date.now(),
): NodeView {
  if (now - sampleAt > LIVE_SAMPLE_MAX_AGE_MS) return view;
  const current = (at: string | null) => !!at && now - new Date(at).getTime() <= STALE_AFTER_MS;
  const at = new Date(sampleAt).toISOString();
  const node: NodeStatus = { ...view.node };
  let changed = false;

  if (!current(node.dht_recorded_at) && (Number.isFinite(sample.temperature) || Number.isFinite(sample.humidity))) {
    node.temperature = Number.isFinite(sample.temperature) ? sample.temperature : null;
    node.humidity = Number.isFinite(sample.humidity) ? sample.humidity : null;
    node.dht_recorded_at = at;
    changed = true;
  }
  if (!current(node.ammonia_recorded_at) && Number.isFinite(sample.ammonia)) {
    node.ammonia_ppm = sample.ammonia;
    node.ammonia_below_detection = sample.ammonia < AMMONIA_DETECTION_LIMIT_PPM;
    node.ammonia_recorded_at = at;
    changed = true;
  }
  return changed ? toNodeView(node, thresholds, now) : view;
}

export function sortNodes<T extends { node: NodeStatus }>(views: T[]): T[] {
  return [...views].sort((a, b) => LOCATION_ORDER[a.node.node_location] - LOCATION_ORDER[b.node.node_location]);
}

export interface HouseSummary {
  level: RiskLevel | null;
  /** The node + parameter that drive the house risk ("High ammonia — Rear section") */
  worst: { view: NodeView; parameter: Parameter | null } | null;
}

/** House risk = the highest risk across all nodes (never an average). */
export function summarizeHouse(views: NodeView[]): HouseSummary {
  const house = aggregateHouseRisk(views.map((v) => ({ node: v, classification: v.classification })));
  if (house.level === null || house.affected.length === 0) return { level: house.level, worst: null };
  const first = house.affected[0];
  return {
    level: house.level,
    worst: { view: first.node, parameter: house.level === 'low' ? null : (first.parameters[0] ?? null) },
  };
}

export const EMPTY_CLASSIFICATION: ReadingClassification = {
  temperature: { parameter: 'temperature', value: null, level: null, direction: null },
  humidity: { parameter: 'humidity', value: null, level: null, direction: null },
  ammonia: { parameter: 'ammonia', value: null, level: null, direction: null },
  overall: null,
  drivers: [],
};

/** The node + parameter the risk banner should talk about (null when all is well or unknown). */
export function bannerDriver(
  selected: NodeView | null,
  summary: HouseSummary,
): { view: NodeView; risk: ParameterRisk } | null {
  if (selected) {
    const p = selected.classification.overall === 'low' ? undefined : selected.classification.drivers[0];
    return p ? { view: selected, risk: selected.classification[p] } : null;
  }
  if (!summary.worst?.parameter) return null;
  return { view: summary.worst.view, risk: summary.worst.view.classification[summary.worst.parameter] };
}

export interface ParameterPick {
  risk: ParameterRisk;
  view: NodeView;
}

/**
 * For the "All sections" view: show, for each parameter, the node where that
 * parameter is worst (highest risk, then furthest from the safe band).
 */
export function worstPerParameter(views: NodeView[], parameter: Parameter): ParameterPick | null {
  let best: ParameterPick | null = null;
  for (const view of views) {
    const risk = view.classification[parameter];
    if (risk.level === null) continue;
    if (!best || riskScore(risk.level) > riskScore(best.risk.level!)) {
      best = { risk, view };
    } else if (
      riskScore(risk.level) === riskScore(best.risk.level!) &&
      risk.value !== null &&
      best.risk.value !== null
    ) {
      const further = risk.direction === 'low' ? risk.value < best.risk.value : risk.value > best.risk.value;
      if (further) best = { risk, view };
    }
  }
  return best;
}
