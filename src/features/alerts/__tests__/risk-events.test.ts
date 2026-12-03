import type { AlertWithNode, NodeStatus } from '@/data/types';
import { DEFAULT_THRESHOLDS } from '@/shared/risk';

import {
  acknowledgeEpisode,
  acknowledgeSeen,
  adviceForEvent,
  applyAlerts,
  applyLive,
  attachAlerts,
  enqueue,
  INITIAL_TRACKER,
  observeNodes,
  observeSample,
  postponeEpisode,
  REPLAY_HIGH_MS,
  type RiskEvent,
  type SampleStreaks,
  type TrackerState,
} from '../risk-events';

const NOW = Date.parse('2026-10-20T06:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const prefs = { notify_moderate: true, notify_device: true };

function node(over: Partial<NodeStatus> = {}): NodeStatus {
  return {
    device_id: 'dev-1',
    device_name: 'node-1',
    house_id: 'house-1',
    house_name: 'Bahay 1',
    node_location: 'rear',
    status: 'online',
    last_seen: ago(1),
    assigned_user_id: 'u1',
    temperature: 30,
    humidity: 60,
    dht_recorded_at: ago(2),
    ammonia_ppm: 3,
    ammonia_below_detection: false,
    ammonia_recorded_at: ago(2),
    dht_latest_status: 'valid',
    ammonia_latest_status: 'valid',
    last_event_type: null,
    last_event_at: null,
    ...over,
  };
}

let nextId = 100;
function alert(over: Partial<AlertWithNode> = {}): AlertWithNode {
  return {
    id: ++nextId,
    device_id: 'dev-1',
    user_id: 'u1',
    dht_reading_id: 1,
    ammonia_reading_id: null,
    parameter: 'temperature',
    risk_level: 'high',
    alert_type: 'health',
    is_critical: false,
    observed_value: 36.2,
    message: 'HIGH — Too hot in Rear section (36.2 °C).',
    status: 'unread',
    device_ref: null,
    pushed_at: null,
    acknowledged_at: null,
    acknowledged_by: null,
    created_at: ago(1),
    updated_at: ago(1),
    node_location: 'rear',
    device_name: 'node-1',
    house_name: 'Bahay 1',
    ...over,
  };
}

const live = (state: TrackerState, nodes: NodeStatus[], now = NOW, profile = prefs) =>
  applyLive(state, observeNodes(nodes, DEFAULT_THRESHOLDS, now), { profile, now });
const saved = (state: TrackerState, alerts: AlertWithNode[], profile = prefs) =>
  applyAlerts(state, alerts, { profile, now: NOW });

/** Tracker after a quiet start: both sources seen once with nothing wrong. */
function started(): TrackerState {
  return saved(live(INITIAL_TRACKER, [node()]).state, []).state;
}

describe('observeNodes', () => {
  it('classifies fresh readings with the configured thresholds', () => {
    const obs = observeNodes([node({ temperature: 36.2 })], DEFAULT_THRESHOLDS, NOW);
    expect(obs.find((o) => o.parameter === 'temperature')).toMatchObject({
      key: 'dev-1:temperature',
      level: 'high',
      direction: 'high',
      value: 36.2,
    });
  });

  it('treats a value exactly on the limit as the lower risk (32 °C is still safe)', () => {
    const obs = observeNodes([node({ temperature: 32 })], DEFAULT_THRESHOLDS, NOW);
    expect(obs.find((o) => o.parameter === 'temperature')?.level).toBe('low');
  });

  it('leaves out stale and missing readings instead of guessing', () => {
    const obs = observeNodes(
      [node({ temperature: 40, dht_recorded_at: ago(20), ammonia_ppm: null })],
      DEFAULT_THRESHOLDS,
      NOW,
    );
    expect(obs).toEqual([]);
  });

  it('returns nothing until thresholds are known', () => {
    expect(observeNodes([node({ temperature: 40 })], [], NOW)).toEqual([]);
  });
});

describe('live readings', () => {
  it('normal readings never pop up', () => {
    const step = live(started(), [node()]);
    expect(step.show).toEqual([]);
  });

  it('pops up when a reading becomes Moderate, then again when it becomes High', () => {
    let state = started();
    let step = live(state, [node({ temperature: 33 })]);
    expect(step.show.map((e) => e.level)).toEqual(['moderate']);
    state = step.state;

    step = live(state, [node({ temperature: 33.5 })]);
    expect(step.show).toEqual([]); // same condition, no repeat

    step = live(step.state, [node({ temperature: 36 })]);
    expect(step.show.map((e) => e.level)).toEqual(['high']);

    step = live(step.state, [node({ temperature: 34 })]);
    expect(step.show).toEqual([]); // easing to Moderate is not a new alert
  });

  it('reports recovery once the reading is back in the safe range', () => {
    let step = live(started(), [node({ humidity: 85 })]);
    step = live(step.state, [node({ humidity: 65 })]);
    expect(step.recovered).toEqual([expect.objectContaining({ key: 'dev-1:humidity', parameter: 'humidity' })]);
    // …and the next problem is a new episode.
    step = live(step.state, [node({ humidity: 85 })]);
    expect(step.show).toHaveLength(1);
  });

  it('a stale reading neither clears nor repeats a condition', () => {
    let step = live(started(), [node({ temperature: 36 })]);
    step = live(step.state, [node({ temperature: 30, dht_recorded_at: ago(30) })]);
    expect(step.recovered).toEqual([]);
    step = live(step.state, [node({ temperature: 36 })]);
    expect(step.show).toEqual([]);
  });

  it('on app start shows a High condition, and tracks Moderate quietly', () => {
    const step = live(INITIAL_TRACKER, [
      node({ temperature: 36 }),
      node({ device_id: 'dev-2', humidity: 75, node_location: 'front' }),
    ]);
    expect(step.show.map((e) => e.key)).toEqual(['dev-1:temperature']);
    // The quiet Moderate one still pops up if it gets worse.
    const next = live(step.state, [node({ device_id: 'dev-2', humidity: 85, node_location: 'front' })]);
    expect(next.show.map((e) => `${e.key}:${e.level}`)).toEqual(['dev-2:humidity:high']);
  });

  it('respects the Moderate warnings setting but always shows High', () => {
    const off = { notify_moderate: false, notify_device: true };
    expect(live(started(), [node({ temperature: 33 })], NOW, off).show).toEqual([]);
    expect(live(started(), [node({ temperature: 36 })], NOW, off).show).toHaveLength(1);
  });
});

describe('saved alerts', () => {
  it('pops up for a new unread alert', () => {
    const a = alert();
    const step = saved(started(), [a]);
    expect(step.show).toEqual([expect.objectContaining({ key: 'dev-1:temperature', alertIds: [a.id], level: 'high' })]);
  });

  it('does not pop up twice for the same alert', () => {
    const a = alert();
    const first = saved(started(), [a]);
    expect(saved(first.state, [a]).show).toEqual([]);
  });

  it('skips acknowledged alerts and fan/lamp notices', () => {
    const step = saved(started(), [
      alert({ status: 'acknowledged' }),
      alert({ alert_type: 'actuator', parameter: null }),
    ]);
    expect(step.show).toEqual([]);
  });

  it('on app start shows only recent unread High alerts', () => {
    const recent = alert();
    const old = alert({ device_id: 'dev-9', created_at: new Date(NOW - REPLAY_HIGH_MS - 60_000).toISOString() });
    const moderate = alert({ device_id: 'dev-8', risk_level: 'moderate' });
    const step = saved(INITIAL_TRACKER, [recent, old, moderate]);
    expect(step.show.map((e) => e.alertIds[0])).toEqual([recent.id]);
  });

  it('joins an alert to a live pop-up already shown for the same condition', () => {
    const shown = live(started(), [node({ temperature: 36 })]);
    expect(shown.show).toHaveLength(1);
    const a = alert();
    const step = saved(shown.state, [a]);
    expect(step.show).toEqual([]);
    expect(step.attached).toEqual([{ key: 'dev-1:temperature', alertId: a.id }]);
  });

  it('a higher alert than the live pop-up still pops up', () => {
    const shown = live(started(), [node({ temperature: 33 })]);
    const step = saved(shown.state, [alert({ risk_level: 'high' })]);
    expect(step.show.map((e) => e.level)).toEqual(['high']);
  });

  it('a live reading at the level of a shown alert does not pop up again', () => {
    const step = saved(started(), [alert()]);
    expect(live(step.state, [node({ temperature: 36.5 })]).show).toEqual([]);
  });

  it('sensor problems always pop up for each new alert (no reading to compare)', () => {
    const step = saved(started(), [
      alert({ alert_type: 'device', parameter: null, risk_level: 'moderate', observed_value: null }),
    ]);
    expect(step.show.map((e) => e.key)).toEqual(['dev-1:device']);
  });
});

describe('acknowledge and remind', () => {
  it('"Remind me later" brings a High condition back after the interval, not before', () => {
    let state = live(started(), [node({ temperature: 36 })]).state;
    state = postponeEpisode(state, 'dev-1:temperature', NOW, 15);
    expect(live(state, [node({ temperature: 36 })], NOW + 10 * 60_000).show).toEqual([]);
    const later = live(state, [node({ temperature: 36, dht_recorded_at: ago(-14) })], NOW + 16 * 60_000);
    expect(later.show).toHaveLength(1);
    // …once.
    expect(live(later.state, [node({ temperature: 36, dht_recorded_at: ago(-14) })], NOW + 17 * 60_000).show).toEqual(
      [],
    );
  });

  it('no reminder once the user said "I Understand"', () => {
    let state = live(started(), [node({ temperature: 36 })]).state;
    state = postponeEpisode(state, 'dev-1:temperature', NOW, 15);
    state = acknowledgeEpisode(state, 'dev-1:temperature');
    expect(live(state, [node({ temperature: 36, dht_recorded_at: ago(-14) })], NOW + 16 * 60_000).show).toEqual([]);
  });

  it('no reminder once the saved alert was acknowledged elsewhere (Alerts screen)', () => {
    const a = alert();
    let state = saved(started(), [a]).state;
    state = postponeEpisode(state, 'dev-1:temperature', NOW, 15);
    state = acknowledgeSeen(state, new Set([a.id]));
    expect(live(state, [node({ temperature: 36, dht_recorded_at: ago(-14) })], NOW + 16 * 60_000).show).toEqual([]);
  });

  it('no reminder for Moderate', () => {
    let state = live(started(), [node({ temperature: 33 })]).state;
    state = postponeEpisode(state, 'dev-1:temperature', NOW, 15);
    expect(state.episodes['dev-1:temperature'].remindAt).toBeNull();
  });

  it('a reminder is not shown if the reading is back to normal', () => {
    let state = live(started(), [node({ temperature: 36 })]).state;
    state = postponeEpisode(state, 'dev-1:temperature', NOW, 15);
    expect(live(state, [node({ temperature: 30, dht_recorded_at: ago(-14) })], NOW + 16 * 60_000).show).toEqual([]);
  });
});

describe('enqueue', () => {
  const ev = (key: string, level: RiskEvent['level'], over: Partial<RiskEvent> = {}): RiskEvent => ({
    key,
    alertIds: [],
    deviceId: 'dev-1',
    alertType: 'health',
    parameter: 'temperature',
    level,
    direction: 'high',
    value: 36,
    belowDetection: false,
    estimated: false,
    isCritical: false,
    message: null,
    location: 'rear',
    houseName: 'Bahay 1',
    detectedAt: ago(1),
    ...over,
  });

  it('puts High in front of a Moderate already on screen', () => {
    const queue = enqueue([ev('a', 'moderate')], [ev('b', 'high')]);
    expect(queue.map((e) => e.key)).toEqual(['b', 'a']);
  });

  it('a later Moderate does not replace a High on screen', () => {
    const queue = enqueue([ev('a', 'high')], [ev('b', 'moderate', { detectedAt: ago(0) })]);
    expect(queue[0].key).toBe('a');
  });

  it('keeps one pop-up per condition, the worse one, with every alert id', () => {
    const queue = enqueue([ev('a', 'moderate', { alertIds: [1] })], [ev('a', 'high', { alertIds: [2] })]);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ level: 'high', alertIds: [1, 2] });
  });

  it('attaches saved alerts to the matching pop-up', () => {
    const queue = attachAlerts([ev('a', 'high')], [{ key: 'a', alertId: 7 }]);
    expect(queue[0].alertIds).toEqual([7]);
  });
});

describe('adviceForEvent', () => {
  const health = { alertType: 'health' as const, direction: null };

  it('gives the issue, the action and the limit that was crossed', () => {
    expect(
      adviceForEvent({ ...health, parameter: 'temperature', level: 'high', value: 36.2 }, DEFAULT_THRESHOLDS),
    ).toEqual({
      issueKey: 'issue.temperature.high',
      actionKey: 'action.temperature.high.high',
      direction: 'high',
      limit: { side: 'above', value: 35 },
    });
  });

  it('uses the warning limit for Moderate and the low side for cold', () => {
    expect(
      adviceForEvent({ ...health, parameter: 'temperature', level: 'moderate', value: 27 }, DEFAULT_THRESHOLDS),
    ).toMatchObject({ issueKey: 'issue.temperature.low', limit: { side: 'below', value: 28 } });
    expect(
      adviceForEvent({ ...health, parameter: 'ammonia', level: 'high', value: 30 }, DEFAULT_THRESHOLDS),
    ).toMatchObject({ actionKey: 'action.ammonia.high.high', limit: { side: 'above', value: 15 } });
  });

  it('conflict alerts use the conflict advice', () => {
    expect(
      adviceForEvent({ alertType: 'conflict', parameter: null, level: 'high', direction: null, value: null }, []),
    ).toMatchObject({ issueKey: 'issue.conflict', actionKey: 'action.conflict' });
  });

  it('sensor problems have no made-up advice (the server message explains them)', () => {
    expect(
      adviceForEvent({ alertType: 'device', parameter: null, level: 'moderate', direction: null, value: null }, []),
    ).toEqual({ issueKey: null, actionKey: null, direction: null, limit: null });
  });
});

describe('observeSample (sensor connected directly over Bluetooth)', () => {
  const opts = { deviceId: 'direct:AA', label: 'Bluetooth sensor', confirm: 3 };
  const sample = (temperature: number, over: Partial<{ humidity: number; ammonia: number }> = {}) => ({
    temperature,
    humidity: 60,
    ammonia: 3,
    ...over,
  });
  function feed(temps: number[], streaks: SampleStreaks = {}) {
    let state = streaks;
    let last: ReturnType<typeof observeSample>['observations'] = [];
    for (const t of temps) {
      const r = observeSample(state, sample(t), ago(0), DEFAULT_THRESHOLDS, opts);
      state = r.streaks;
      last = r.observations;
    }
    return { streaks: state, temperature: last.find((o) => o.parameter === 'temperature') };
  }

  it('a level counts only after 3 samples in a row agree', () => {
    expect(feed([36, 36]).temperature).toBeUndefined();
    expect(feed([36, 36, 36]).temperature).toMatchObject({ key: 'direct:AA:temperature', level: 'high' });
  });

  it('one odd sample neither raises nor clears a condition', () => {
    expect(feed([36, 36, 30, 36]).temperature).toBeUndefined();
    const { streaks } = feed([36, 36, 36]);
    expect(feed([30], streaks).temperature).toBeUndefined(); // still High, not confirmed back to normal
    expect(feed([30, 30, 30], streaks).temperature).toMatchObject({ level: 'low' });
  });

  it('read failures are skipped, not treated as safe', () => {
    const { streaks } = feed([36, 36, 36]);
    const r = observeSample(streaks, sample(NaN), ago(0), DEFAULT_THRESHOLDS, opts);
    expect(r.observations.find((o) => o.parameter === 'temperature')).toBeUndefined();
    expect(r.streaks.temperature).toEqual(streaks.temperature);
  });

  it('marks the uncalibrated ammonia estimate as an estimate', () => {
    let streaks: SampleStreaks = {};
    let obs: ReturnType<typeof observeSample>['observations'] = [];
    for (let i = 0; i < 3; i++) {
      ({ streaks, observations: obs } = observeSample(
        streaks,
        { ...sample(30, { ammonia: 26 }), ammoniaEstimated: true },
        ago(0),
        DEFAULT_THRESHOLDS,
        opts,
      ));
    }
    expect(obs.find((o) => o.parameter === 'ammonia')).toMatchObject({ level: 'high', estimated: true, value: 26 });
  });

  it('feeds the same pop-up rules as node readings', () => {
    const { streaks } = feed([36, 36]);
    const r = observeSample(streaks, sample(36), ago(0), DEFAULT_THRESHOLDS, opts);
    const step = applyLive(started(), r.observations, { profile: prefs, now: NOW });
    expect(step.show).toEqual([expect.objectContaining({ key: 'direct:AA:temperature', level: 'high', alertIds: [] })]);
  });
});
